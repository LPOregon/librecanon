import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, signIn, noteRow } from "./helpers";

// Slice 3 of two-verbs: the chair's step in a proposal's note, and what the note says to everyone.
const note = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const marks = (page: Page, id: string) => page.locator(`.doc [data-owners~="${id}"]`);
const toText = async (page: Page, query = "") => {
  await page.goto(`/#/birthday-party/text${query}`);
  await expect(page.locator(".doc .line").first()).toBeVisible();
};
const decidedAgainst = (json: any) =>
  Object.assign(proposal(json, "1"), {
    locked: true,
    status: "not-recommended",
    statusHistory: [{ id: "9", status: "not-recommended", date: "2026-11-12", by: "Chris Chair", consensus: true }],
  });

test("a proposal decided against keeps its note and is not drawn or counted", async ({ page }) => {
  await toText(page);
  const units = await page.locator("[data-unit]").count();
  await patch(page, decidedAgainst);
  await page.reload(); // the same hash again would not read the snapshot
  await expect(page.getByText("17 proposed changes are shown in the text.")).toBeVisible();
  await expect(page.locator("[data-unit]")).toHaveCount(units);
  await expect(marks(page, "1")).toHaveCount(0);
  await note(page, "1").locator(".note-head").click();
  await expect(note(page, "1")).toContainText("Not shown in the text: the committee decided against it.");
  await expect(note(page, "1").getByRole("link", { name: "Open proposal", exact: true })).toBeVisible();
  for (const name of ["Hide in the text", "Show only this", "Change the wording"])
    await expect(note(page, "1").getByRole("button", { name })).toHaveCount(0);
});

test("a link to the note of a proposal decided against opens it, and it no longer competes", async ({ page }) => {
  await toText(page);
  await note(page, "5").locator(".note-head").click();
  await expect(note(page, "5")).toContainText("Conflicts with #5-alt");
  await patch(page, (json) => {
    decidedAgainst(json);
    decided(json, "5-alt", "not-recommended");
  });
  await toText(page, "?note=1");
  await page.reload();
  await expect(note(page, "1").locator(".note-actions")).toBeVisible();
  await note(page, "5").locator(".note-head").click();
  await expect(note(page, "5").locator(".note-actions")).toBeVisible();
  await expect(note(page, "5")).not.toContainText("Conflicts with");
});

test("a recommendation removed from the report is not said to be decided against", async ({ page }) => {
  await patch(page, (json) => {
    decided(json, "1", "recommended");
    proposal(json, "1").placementHistory = [
      {
        id: "1",
        decision: "9",
        question: "Remove it",
        placement: "cut",
        carried: true,
        boundRev: 1,
        by: "Chris Chair",
        date: "2026-12-21",
        consensus: true,
      },
    ];
  });
  await toText(page);
  await note(page, "1").locator(".note-head").click();
  await expect(note(page, "1")).toContainText("Not shown in the text: the committee removed it from the report.");
  await expect(note(page, "1")).not.toContainText("decided against");
});

const CHAIR = { name: "Jeanne Sato", roles: { "birthday-party": "chair" } };
const MEMBER = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
/** One proposal's own step: a note also holds the steps of its amendments. */
const step = (page: Page, id: string) => page.locator(`.margin-card [data-step="${id}"]`).first();
const button = (page: Page, id: string, name: string) => step(page, id).getByRole("button", { name, exact: true });
const todayHere = (page: Page) => page.evaluate(() => new Date().toLocaleDateString("en-CA"));
/** Its vote is open: under consideration, undecided. */
const voteOpen = (json: any, id: string) =>
  Object.assign(proposal(json, id), {
    locked: true,
    considerationHistory: [{ id: "1", action: "begin", boundRev: 1, by: "Chris Chair", date: "2026-12-20" }],
  });
const decided = (json: any, id: string, status: string) =>
  Object.assign(proposal(json, id), {
    locked: true,
    status,
    statusHistory: [{ id: "9", status, date: "2026-12-20", by: "Chris Chair", consensus: true }],
  });
/** Text as `who`, with #`id`'s note open. */
const openNote = async (page: Page, id: string, who = CHAIR) => {
  await signIn(page, who);
  await toText(page);
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  await note(page, id).locator(".note-head").click();
  await expect(note(page, id).locator(".note-actions")).toBeVisible();
};
const statuses = (sent: Array<{ path: string; body: Record<string, any> }>) =>
  sent.filter((s) => s.path === "/api/status").map((s) => s.body);

test("the chair opens the vote, and the note then offers the results", async ({ page }) => {
  let open = false;
  await patch(page, (json) => open && voteOpen(json, "1"));
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await expect(step(page, "1")).toContainText("Opening the vote freezes the wording until you record the result.");
  open = true;
  await button(page, "1", "Open the vote").click();
  await expect(page.getByText("The vote on #1 is open. Its wording is frozen until you record the result.")).toBeVisible();
  await expect(button(page, "1", "Recommended")).toBeVisible();
  await expect(step(page, "1")).toBeFocused();
  await expect(note(page, "1").locator(".note-head")).toContainText("Vote open");
  await expect(note(page, "1")).toContainText("Vote open since 20 Dec 2026. The wording is frozen.");
  expect(statuses(sent)).toEqual([
    { set: "birthday-party", number: 1, event: "consider", expectedRev: 1, date: await todayHere(page), reopens: [] },
  ]);
});

test("a second tab's Open the vote is refused, reads the record again and shows the results", async ({ page }) => {
  let open = false;
  await patch(page, (json) => open && voteOpen(json, "1"));
  await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "locked" } }]);
  await openNote(page, "1");
  open = true;
  await button(page, "1", "Open the vote").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText("Its vote is already open.");
  await expect(page.getByText("Its vote is already open.")).toHaveCount(1);
  await expect(button(page, "1", "Recommended")).toBeVisible();
  await expect(button(page, "1", "Open the vote")).toHaveCount(0);
  await button(page, "1", "Recommended").click();
  await expect(step(page, "1").getByRole("alert")).toHaveCount(0);
});

test("the chair's own recorded result does not mark the proposal Updated for that chair", async ({ page }) => {
  let done = false;
  // #2 is the control: someone else's change to it is marked, which also says the marks have been read.
  await patch(page, (json) => (done ? (decided(json, "1", "recommended"), (proposal(json, "2").revision = 9)) : voteOpen(json, "1")));
  // The answer is held back until the note is shut: an open note reads the proposal, and so marks it seen, by itself.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/status", async (route) => {
    await held;
    done = true;
    // The Worker answers with the status now recorded.
    await route.fulfill({ json: { ok: true, status: "recommended", dataVersion: 2 } });
  });
  await signIn(page, CHAIR);
  // Opened once, so this browser holds what was last seen.
  for (const id of ["2", "1"]) {
    await page.goto(`/#/birthday-party/p/${id}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  await toText(page);
  await note(page, "1").locator(".note-head").click();
  await button(page, "1", "Recommended").click();
  await button(page, "1", "By consensus").click();
  await note(page, "1").locator(".note-head").click();
  await expect(button(page, "1", "By consensus")).toBeHidden();
  answer();
  await expect(page.getByText("#1 recorded as Recommended, by consensus.")).toBeVisible();
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("button", { name: /^Updated \d/ })).toHaveText("Updated 1");
});

test("the nav's Combined count drops a selected proposal the moment it is decided against", async ({ page }) => {
  let done = false;
  await patch(page, (json) => (done ? decided(json, "1", "not-recommended") : voteOpen(json, "1")));
  await page.route("**/api/status", async (route) => {
    done = true;
    await route.fulfill({ json: { ok: true, status: "not-recommended", dataVersion: 2 } });
  });
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party");
  await page.getByRole("checkbox", { name: "Select #1", exact: true }).check();
  await page.getByRole("checkbox", { name: "Select #4.2" }).check();
  const nav = page.getByRole("navigation", { name: "Main" });
  const combined = nav.getByRole("link", { name: /^Combined/ });
  await expect(combined).toHaveText(/Combined\s*2\s*$/);
  // To the text within the app: a reload would forget the selection.
  await nav.getByRole("link", { name: "Bylaws" }).click();
  await note(page, "1").locator(".note-head").click();
  await button(page, "1", "Not recommended").click();
  await button(page, "1", "By consensus").click();
  await expect(combined).toHaveText(/Combined\s*1\s*$/);
});

test("a result on wording that moved is refused, and the form keeps what was typed and binds the new revision", async ({ page }) => {
  let rev = 1;
  await patch(page, (json) => Object.assign(voteOpen(json, "1"), { revision: rev }));
  const sent = await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "stale-revision" }, times: 1 }]);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  await step(page, "1").getByLabel("Decided at or by").fill("Ballot 12");
  rev = 2;
  await button(page, "1", "By consensus").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText(
    "Its wording changed since this page was read. Read it again, then record the result.",
  );
  await expect(step(page, "1").getByLabel("Decided at or by")).toHaveValue("Ballot 12");
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Recommended, by consensus.")).toBeVisible();
  expect(statuses(sent).map((b) => b.expectedRev)).toEqual([1, 2]);
});

test("a proposal hidden before it was decided against is still hidden when it is reopened", async ({ page }) => {
  let against = false;
  await patch(page, (json) => against && decidedAgainst(json));
  await mockWrites(page);
  await openNote(page, "1");
  const head = note(page, "1").locator(".note-head");
  const hide = async (id: string) => (await noteRow(note(page, id), "Hide in the text")).click();
  await hide("1");
  await expect(head).toContainText("Hidden");
  // Any write reads the record again.
  await note(page, "7").locator(".note-head").click();
  against = true;
  await button(page, "7", "Open the vote").click();
  await expect(head).toContainText("Not recommended");
  await expect(head).not.toContainText("Hidden");
  await hide("7");
  against = false;
  await button(page, "7", "Open the vote").click();
  await expect(head).toContainText("Hidden");
});

test("wording that arrives while the form is open is shown before a result is sent for it", async ({ page }) => {
  let later = false;
  await patch(page, (json) => {
    Object.assign(voteOpen(json, "1"), { revision: later ? 2 : 1 });
    if (later) voteOpen(json, "7");
  });
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  await note(page, "7").locator(".note-head").click();
  later = true;
  await button(page, "7", "Open the vote").click();
  await expect(button(page, "7", "Recommended")).toBeVisible();
  await button(page, "1", "By consensus").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText(
    "Its wording changed since this page was read. Read it again, then record the result.",
  );
  expect(statuses(sent).map((b) => b.number)).toEqual([15]); // #7
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Recommended, by consensus.")).toBeVisible();
  expect(statuses(sent).at(-1)).toMatchObject({ number: 1, expectedRev: 2 });
});

test("a lost answer is settled from the record, with no second write", async ({ page }) => {
  let open = false;
  await patch(page, (json) => open && voteOpen(json, "1"));
  let posts = 0;
  await page.route("**/api/status", (route) => (posts++, (open = true), route.abort()));
  await openNote(page, "1");
  await button(page, "1", "Open the vote").click();
  await expect(step(page, "1").getByRole("alert")).toContainText("Opening the vote on #1 could not be confirmed");
  await expect(button(page, "1", "Open the vote")).toBeDisabled();
  await button(page, "1", "Check the record").click();
  await expect(button(page, "1", "Recommended")).toBeEnabled();
  await expect(step(page, "1").getByRole("alert")).toHaveCount(0);
  await expect(step(page, "1")).toBeFocused();
  expect(posts).toBe(1);
});

test("a saved vote the page could not read back offers the read, and says nothing once it is read", async ({ page }) => {
  let open = false;
  let fail = false;
  await patch(page, (json) => open && voteOpen(json, "1"));
  await mockWrites(page);
  await openNote(page, "1");
  await page.route(/snapshot/, (route) => (fail ? route.abort() : route.fallback()));
  open = fail = true;
  await button(page, "1", "Open the vote").click();
  await expect(step(page, "1").getByRole("alert")).toContainText("The last change was saved, but the page could not refresh.");
  fail = false;
  await button(page, "1", "Retry refresh").click();
  await expect(button(page, "1", "Recommended")).toBeEnabled();
  await expect(step(page, "1").getByRole("alert")).toHaveCount(0);
});

test("a session that ended says so where it can be read, and the step goes", async ({ page }) => {
  await patch(page, (json) => voteOpen(json, "1"));
  await mockWrites(page, [{ path: "/api/status", status: 401, json: { error: "signed-out" } }]);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("You are signed out, so nothing was recorded. Sign in and try again.")).toBeVisible();
  await expect(step(page, "1")).toHaveCount(0);
  await expect(note(page, "1").locator(".note-head")).toBeFocused();
});

test("a refusal returns focus to the step, but not out of a field being typed in", async ({ page }) => {
  await patch(page, (json) => voteOpen(json, "1"));
  await openNote(page, "1");
  const held: Array<() => Promise<void>> = [];
  await page.route("**/api/status", (route) => {
    held.push(() => route.fulfill({ status: 409, json: { error: "amendment-pending" } }));
  });
  await button(page, "1", "Recommended").click();
  for (const typing of [false, true]) {
    await button(page, "1", "By consensus").click();
    await expect.poll(() => held.length).toBe(1);
    const ballot = step(page, "1").getByLabel("Decided at or by");
    if (typing) await ballot.focus();
    await held.pop()!();
    await expect(button(page, "1", "By consensus")).toBeEnabled();
    await expect(typing ? ballot : step(page, "1")).toBeFocused();
  }
});

test("a refused result does not offer its date and name afterwards", async ({ page }) => {
  await patch(page, (json) => {
    voteOpen(json, "1");
    voteOpen(json, "2").considerationHistory[0].id = "2";
  });
  await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "decided" } }]);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  await step(page, "1").getByLabel("Decided at or by").fill("email");
  await button(page, "1", "By consensus").click();
  await expect(step(page, "1").getByRole("alert")).toBeVisible();
  await note(page, "2").locator(".note-head").click();
  await button(page, "2", "Recommended").click();
  await expect(step(page, "2").getByLabel("Decided at or by")).toBeVisible();
  await expect(step(page, "2").getByRole("button", { name: /^Same as the last one/ })).toHaveCount(0);
});

test("a refusal whose reread fails says to reload", async ({ page }) => {
  let fail = false;
  await patch(page, (json) => voteOpen(json, "1"));
  await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "decided" } }]);
  await openNote(page, "1");
  await page.route(/snapshot/, (route) => (fail ? route.abort() : route.fallback()));
  await button(page, "1", "Recommended").click();
  fail = true;
  await button(page, "1", "By consensus").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText("The record could not be read again. Reload the page before trying again.");
});

test("each manner sends itself, the typed date, and the ballot only when typed", async ({ page }) => {
  await patch(page, (json) => voteOpen(json, "1"));
  const sent = await mockWrites(page);
  await openNote(page, "1");
  const common = { set: "birthday-party", number: 1, event: "status", expectedRev: 1 };

  await button(page, "1", "Recommended").click();
  await expect(step(page, "1").getByLabel("Decided on")).toBeFocused();
  await expect(step(page, "1").getByLabel("Reason")).toHaveCount(0); // only a result that turns a proposal down takes one
  await button(page, "1", "Without objection").click();
  await expect(page.getByText("#1 recorded as Recommended, without objection.")).toBeVisible();

  await button(page, "1", "Recommended").click();
  await step(page, "1").getByLabel("Decided on").fill("2026-12-01");
  await step(page, "1").getByLabel("Decided at or by").fill(" Ballot 12 ");
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Recommended, by consensus.")).toBeVisible();
  await button(page, "1", "Recommended").click();
  await button(page, "1", "Back").click();
  await expect(button(page, "1", "Recommended")).toBeFocused();

  await button(page, "1", "Not recommended").click();
  await step(page, "1").getByLabel("Reason").fill(" Too wide ");
  await step(page, "1").getByLabel("Yes", { exact: true }).fill("2");
  await step(page, "1").getByLabel("No", { exact: true }).fill("7");
  await step(page, "1").getByLabel("No", { exact: true }).press("Enter");
  await expect(page.getByText("#1 recorded as Not recommended, 2 yes, 7 no, 0 abstain.")).toBeVisible();

  const date = await todayHere(page);
  expect(statuses(sent)).toEqual([
    { ...common, status: "recommended", date, withoutObjection: true },
    { ...common, status: "recommended", date: "2026-12-01", ballot: "Ballot 12", consensus: true },
    // The form opens on today with no name: an earlier result's date and name are offered, never filled in.
    {
      ...common,
      status: "not-recommended",
      date,
      note: "Too wide",
      tally: { yes: 2, no: 7, abstain: 0 },
    },
  ]);
});

test("a missing or empty count and a date after today are refused on the field", async ({ page }) => {
  await patch(page, (json) => voteOpen(json, "1"));
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  const at = (name: string) => step(page, "1").getByRole("group", { name: "or counted:" }).getByRole("textbox", { name, exact: true });
  await button(page, "1", "Record count").click();
  await expect(at("Yes")).toBeFocused();
  await expect(at("Yes")).toHaveAccessibleDescription("Enter a whole number.");
  await at("Yes").fill("0");
  await at("No").fill("0");
  await button(page, "1", "Record count").click();
  await expect(at("Yes")).toHaveAccessibleDescription("No votes are counted.");
  await step(page, "1").getByLabel("Decided on").fill("2099-01-01");
  await button(page, "1", "By consensus").click();
  await expect(step(page, "1").getByLabel("Decided on")).toBeFocused();
  await expect(step(page, "1").getByLabel("Decided on")).toHaveAccessibleDescription("Decided on must be between 2000-01-01 and today.");
  expect(sent).toHaveLength(0);
});

test("a member sees the record and no step", async ({ page }) => {
  await patch(page, (json) => voteOpen(json, "1"));
  await openNote(page, "1", MEMBER);
  await expect(note(page, "1")).toContainText("Vote open since 20 Dec 2026.");
  await expect(step(page, "1")).toHaveCount(0);
});

test("a member whose role a status names records it, only while the vote is open", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).config.statuses.find((s: any) => s.id === "ratify").roles = ["member", "chair"];
    voteOpen(json, "1");
  });
  await openNote(page, "1", MEMBER);
  await expect(step(page, "1").getByRole("button")).toHaveText(["To ratify"]);
  await note(page, "2").locator(".note-head").click();
  await expect(note(page, "2").locator(".note-actions")).toBeVisible();
  await expect(step(page, "2")).toHaveCount(0);
});

test("a set with no result for this kind says so", async ({ page }) => {
  await patch(page, (json) => {
    const { config } = birthdayParty(json);
    config.statuses = config.statuses.filter((s: any) => !s.decided || !s.applies_to.includes("proposal"));
    voteOpen(json, "1");
  });
  await openNote(page, "1");
  await expect(step(page, "1")).toContainText("This set has no result to record for this kind of proposal.");
});

test("an amendment to decide comes first", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), { parentId: "2", depth: 1, status: "pending" });
  });
  await openNote(page, "2");
  await expect(step(page, "2")).toContainText("Decide #1 first: it changes this proposal.");
  await expect(step(page, "2").getByRole("button")).toHaveCount(0);
});

test("recommending a proposal that competes with a recommended one says so", async ({ page }) => {
  await patch(page, (json) => {
    decided(json, "5-alt", "recommended");
    voteOpen(json, "5");
  });
  await openNote(page, "5");
  await button(page, "5", "Recommended").click();
  await expect(step(page, "5")).toContainText("Conflicts with #5-alt (Recommended): both change the same place in the text.");
  await button(page, "5", "Back").click();
  await button(page, "5", "Not recommended").click();
  await expect(step(page, "5")).not.toContainText("Conflicts with");
});

test("a change being typed keeps its words when its vote opens, and becomes an amendment", async ({ page }) => {
  let open = false;
  // The chair opens #1's vote; the reread also brings #7's, opened in another tab.
  await patch(page, (json) => open && [voteOpen(json, "1"), voteOpen(json, "7")]);
  await mockWrites(page);
  await openNote(page, "1");
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  const card = page.getByRole("region", { name: "Your change" });
  await page.locator('.doc ins[data-owners="7"]').first().click();
  await expect(field).toBeFocused();
  await field.fill((await field.inputValue()).replace("Ten days", "Twenty days"));
  await expect(card.getByRole("button", { name: "Propose as an amendment", exact: true })).toHaveCount(0);
  open = true;
  await button(page, "1", "Open the vote").click();
  await expect(card.getByRole("button", { name: "Propose as an amendment", exact: true })).toBeVisible();
  await expect(field).toHaveValue(/Twenty days/);
});

const counted = (json: any, id: string, more: object = {}) =>
  Object.assign(proposal(json, id), {
    locked: true,
    status: "recommended",
    statusHistory: [
      {
        id: "9",
        status: "recommended",
        date: "2026-12-20",
        by: "Chris Chair",
        tally: { yes: 7, no: 2, abstain: 0 },
        ballot: "Ballot 12",
        ...more,
      },
    ],
  });
const fixed = (id: number, yes: number, no: number) => ({
  id,
  tally: { yes, no, abstain: 0 },
  reason: "miscopied",
  source: "minutes",
  date: "2026-12-22",
  by: "Chris Chair",
});
/** By its name as heard: the text of a label also holds its field's error. */
const field = (page: Page, id: string, name: string) => step(page, id).getByRole("textbox", { name, exact: true });

test("the chair holds a proposal over to a later day, saying why", async ({ page }) => {
  let held = false;
  await patch(page, (json) => {
    if (held)
      proposal(json, "1").stateHistory = [
        { event: "held-over", by: "Chris Chair", date: "2026-12-20", to: "2099-01-03", note: "waiting for counsel" },
      ];
  });
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Hold over").click();
  await expect(field(page, "1", "Hold over until")).toBeFocused();
  await button(page, "1", "Hold over").click();
  await expect(field(page, "1", "Hold over until")).toHaveAccessibleDescription("Say until when.");
  await expect(field(page, "1", "Hold over until")).toBeFocused();
  await expect(field(page, "1", "Why?")).toHaveAccessibleDescription("Say why it is being held over.");
  await field(page, "1", "Why?").fill(" waiting for counsel ");
  await field(page, "1", "Hold over until").fill("2020-01-01");
  await button(page, "1", "Hold over").click();
  await expect(field(page, "1", "Hold over until")).toHaveAccessibleDescription(
    "Hold over to a later day. Every open item is already on the next meeting's list.",
  );
  expect(sent).toHaveLength(0);
  await field(page, "1", "Hold over until").fill("2099-01-03");
  held = true;
  await button(page, "1", "Hold over").click();
  await expect(page.getByText("#1 held over until 3 Jan 2099.")).toBeVisible();
  await expect(note(page, "1")).toContainText("Held over until 3 Jan 2099: waiting for counsel.");
  await expect(note(page, "1").locator(".note-head")).toContainText("Held over");
  await expect(button(page, "1", "Open the vote")).toBeVisible(); // the form closed
  await expect(step(page, "1")).toBeFocused();
  expect(sent.map((x) => [x.path, x.body])).toEqual([
    [
      "/api/proposal/1/hold-over",
      { set: "birthday-party", to: "2099-01-03", note: "waiting for counsel", expectedRev: 1, date: await todayHere(page) },
    ],
  ]);
});

test("a hold-over whose answer was lost is found on the record, and its form is not left to be sent again", async ({ page }) => {
  let held = false;
  await patch(page, (json) => {
    voteOpen(json, "1");
    if (held) proposal(json, "1").stateHistory = [{ event: "held-over", by: "C", date: "2026-12-20", to: "2099-01-03", note: "counsel" }];
  });
  await page.route("**/hold-over", (route) => ((held = true), route.abort()));
  await openNote(page, "1");
  await button(page, "1", "Hold over").click();
  await field(page, "1", "Hold over until").fill("2099-01-03");
  await field(page, "1", "Why?").fill("counsel");
  await button(page, "1", "Hold over").click();
  await button(page, "1", "Check the record").click();
  await expect(note(page, "1")).toContainText("Held over until 3 Jan 2099: counsel.");
  await expect(field(page, "1", "Why?")).toHaveCount(0);
  await expect(button(page, "1", "Recommended")).toBeEnabled();
});

test("the chair closes a vote opened by mistake, saying why, and the wording is free again", async ({ page }) => {
  let closed = false;
  await patch(page, (json) => {
    voteOpen(json, "1");
    if (!closed) return;
    const p = proposal(json, "1");
    p.locked = false;
    p.considerationHistory.push({
      id: "2",
      action: "release",
      boundRev: 1,
      by: "Chris Chair",
      date: "2026-12-21",
      authorization: "opened by mistake",
    });
  });
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Close the vote").click();
  await button(page, "1", "Close the vote").click();
  await expect(field(page, "1", "Why close the vote without a result?")).toHaveAccessibleDescription("Say why the vote is being closed.");
  expect(sent).toHaveLength(0);
  await field(page, "1", "Why close the vote without a result?").fill("opened by mistake");
  closed = true;
  await button(page, "1", "Close the vote").click();
  await expect(page.getByText("The vote on #1 is closed. Its wording can change again.")).toBeVisible();
  await expect(button(page, "1", "Open the vote")).toBeVisible();
  await expect(note(page, "1")).toContainText("Earlier: Vote closed without a result on 21 Dec 2026: opened by mistake");
  expect(statuses(sent)).toEqual([
    { set: "birthday-party", number: 1, event: "return_to_drafting", date: await todayHere(page), note: "opened by mistake", opening: 1 },
  ]);
});

test("closing a vote straight after a Reopen starts from the reopening's reason, to edit", async ({ page }) => {
  await patch(page, (json) => {
    voteOpen(json, "1").statusHistory = [
      { id: "9", status: "recommended", date: "2026-12-20", by: "Chris Chair", consensus: true },
      {
        id: "10",
        status: "discussing",
        date: "2026-12-21",
        by: "Chris Chair",
        reconsiders: "9",
        note: "New figures arrived",
      },
    ];
    proposal(json, "1").considerationHistory = [];
    proposal(json, "1").status = "discussing";
  });
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Close the vote").click();
  const why = field(page, "1", "Why close the vote without a result?");
  await expect(why).toHaveValue("New figures arrived");
  await why.fill("New figures arrived; back next month");
  await button(page, "1", "Close the vote").click();
  await expect.poll(() => statuses(sent).map((b) => b.note)).toEqual(["New figures arrived; back next month"]);
});

test("a new result form starts today and blank, and one button repeats how and where the last one was decided", async ({ page }) => {
  await patch(page, (json) => {
    voteOpen(json, "1");
    voteOpen(json, "2").considerationHistory[0].id = "2";
  });
  await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  await expect(step(page, "1").getByRole("button", { name: /^Same as the last one/ })).toHaveCount(0);
  await field(page, "1", "Decided on").fill("2026-12-03");
  await field(page, "1", "Decided at or by").fill("Committee meeting 3 Dec");
  await button(page, "1", "Without objection").click();
  await expect(page.getByText("#1 recorded as Recommended, without objection.")).toBeVisible();
  await note(page, "2").locator(".note-head").click();
  await button(page, "2", "Recommended").click();
  await expect(field(page, "2", "Decided on")).toHaveValue(await todayHere(page));
  await expect(field(page, "2", "Decided at or by")).toHaveValue("");
  await step(page, "2").getByRole("button", { name: "Same as the last one: without objection, Committee meeting 3 Dec" }).click();
  await expect(field(page, "2", "Decided on")).toHaveValue(await todayHere(page));
  await expect(field(page, "2", "Decided at or by")).toHaveValue("Committee meeting 3 Dec");
});

test("a decision already made is recorded in one step, dated back, with no vote opened", async ({ page }) => {
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Record the result").click();
  await button(page, "1", "Recommended").click();
  await field(page, "1", "Decided on").fill("2026-12-03");
  await field(page, "1", "Decided at or by").fill("email");
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Recommended, by consensus.")).toBeVisible();
  expect(statuses(sent)).toEqual([expect.objectContaining({ event: "status", date: "2026-12-03", ballot: "email" })]);
  expect(sent.map((s) => s.path)).toEqual(["/api/status"]);
});

test("the chair reopens a decision: what it drops is said first, and it stays in the note as history", async ({ page }) => {
  let reopened = false;
  await patch(page, (json) => {
    const p = counted(json, "1");
    if (!reopened) {
      p.placementHistory = [
        {
          id: "10",
          decision: "9",
          question: "Q",
          placement: "reserve",
          carried: true,
          boundRev: 1,
          by: "C",
          date: "2026-12-20",
          consensus: true,
        },
      ];
      return;
    }
    p.status = "discussing";
    p.statusHistory.push({
      id: "11",
      status: "discussing",
      date: "2026-12-22",
      by: "Chris Chair",
      reconsiders: "9",
      note: "recorded in error",
    });
  });
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await expect(note(page, "1")).toContainText("Recommended, 7 yes, 2 no, 0 abstain. Decided 20 Dec 2026, Ballot 12.");
  await expect(button(page, "1", "Reopen")).toHaveAttribute(
    "title",
    "Cancels the decision. The item leaves the report until a result is recorded again.",
  );
  await button(page, "1", "Reopen").click();
  await expect(step(page, "1")).toContainText("Reopening #1 drops its placement vote (to the if-time-permits list).");
  await button(page, "1", "Reopen").click();
  await expect(field(page, "1", "Why reopen it?")).toHaveAccessibleDescription("Say why it is being reopened.");
  expect(sent).toHaveLength(0);
  await field(page, "1", "Why reopen it?").fill("recorded in error");
  reopened = true;
  await button(page, "1", "Reopen").click();
  await expect(page.getByText("#1 reopened. Its vote is open again, and the earlier decision stays in its history.")).toBeVisible();
  await expect(button(page, "1", "Recommended")).toBeVisible();
  await expect(note(page, "1")).toContainText("Vote open again since 22 Dec 2026. The wording is frozen.");
  await expect(note(page, "1")).toContainText(
    "Earlier: Recommended, 7 yes, 2 no, 0 abstain, 20 Dec 2026. Reopened 22 Dec 2026: recorded in error",
  );
  expect(statuses(sent)).toEqual([
    {
      set: "birthday-party",
      number: 1,
      event: "status",
      reconsidersEventId: 9,
      date: await todayHere(page),
      note: "recorded in error",
      reopens: [],
    },
  ]);
});

test("reopening a decision someone else already reopened says so, and the step follows the record", async ({ page }) => {
  let reopened = false;
  await patch(page, (json) => (reopened ? voteOpen(json, "1") : counted(json, "1")));
  await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "not-standing" } }]);
  await openNote(page, "1");
  await button(page, "1", "Reopen").click();
  await field(page, "1", "Why reopen it?").fill("again");
  reopened = true;
  await button(page, "1", "Reopen").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText("That decision no longer stands.");
  await expect(button(page, "1", "Recommended")).toBeVisible();
  await expect(field(page, "1", "Why reopen it?")).toHaveCount(0);
});

test("the chair corrects a miscopied count, and the decision stands", async ({ page }) => {
  let corrected = false;
  await patch(page, (json) => counted(json, "1", corrected ? { corrections: [fixed(12, 6, 3)] } : {}));
  const sent = await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Correct the record").click();
  await expect(field(page, "1", "Yes")).toBeFocused();
  for (const [name, value] of [
    ["Yes", "7"],
    ["No", "2"],
    ["Abstain", "0"],
  ] as const)
    await expect(field(page, "1", name)).toHaveValue(value);
  await field(page, "1", "Yes").fill("");
  await button(page, "1", "Save the correction").click();
  await expect(field(page, "1", "Yes")).toBeFocused();
  await expect(field(page, "1", "Why?")).toHaveAccessibleDescription("Say why the count is being corrected.");
  await expect(field(page, "1", "Where the right count is recorded")).toHaveAccessibleDescription("Say where the right count is recorded.");
  expect(sent).toHaveLength(0);
  await field(page, "1", "Yes").fill("6");
  await field(page, "1", "No").fill("3");
  await field(page, "1", "Why?").fill("miscopied");
  await expect(field(page, "1", "Where the right count is recorded")).toHaveAccessibleDescription("Say where the right count is recorded.");
  await field(page, "1", "Where the right count is recorded").fill("minutes");
  await expect(field(page, "1", "Where the right count is recorded")).toHaveAccessibleDescription(
    "The minutes or a ballot sheet, for example.",
  );
  corrected = true;
  await button(page, "1", "Save the correction").click();
  await expect(page.getByText("Count on #1 corrected. The decision is unchanged.")).toBeVisible();
  await expect(button(page, "1", "Correct the record")).toBeVisible(); // the form closed
  await expect(note(page, "1")).toContainText("Recommended, 6 yes, 3 no, 0 abstain · count corrected. Decided 20 Dec 2026, Ballot 12.");
  await expect(note(page, "1")).toContainText(
    "Earlier: Count corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain on 22 Dec 2026: miscopied",
  );
  expect(sent.map((x) => [x.path, x.body])).toEqual([
    [
      "/api/proposal/1/correction",
      {
        set: "birthday-party",
        corrects: 9,
        expected: 0,
        tally: { yes: 6, no: 3, abstain: 0 },
        reason: "miscopied",
        source: "minutes",
        date: await todayHere(page),
      },
    ],
  ]);
});

test("a correction starts from the count that stands, a roll's or a corrected one, and a newer one is shown before it is replaced", async ({
  page,
}) => {
  let latest = 12;
  await patch(page, (json) => {
    counted(json, "1", { corrections: [fixed(12, 6, 3), ...(latest === 14 ? [fixed(14, 5, 4)] : [])] });
    counted(json, "7", {
      tally: undefined,
      roll: [
        { member: "Jeanne Sato", vote: "yes" },
        { member: "Wren Ashby", vote: "no" },
        { member: "Chris Chair", vote: "yes" },
      ],
    });
  });
  const sent = await mockWrites(page, [{ path: /correction$/, status: 409, json: { error: "stale-correction" }, times: 1 }]);
  await openNote(page, "1");
  await note(page, "7").locator(".note-head").click();
  await button(page, "7", "Correct the record").click();
  await expect(field(page, "7", "Yes")).toHaveValue("2");
  await expect(field(page, "7", "No")).toHaveValue("1");

  await button(page, "1", "Correct the record").click();
  await expect(field(page, "1", "Yes")).toHaveValue("6");
  await field(page, "1", "Yes").fill("8");
  await field(page, "1", "Why?").fill("recount");
  await field(page, "1", "Where the right count is recorded").fill("ballots");
  latest = 14;
  await button(page, "1", "Save the correction").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText("Someone recorded a change first. Review the history, then try again.");
  await expect(note(page, "1")).toContainText("Recommended, 5 yes, 4 no, 0 abstain");
  await expect(field(page, "1", "Yes")).toHaveValue("8");
  await button(page, "1", "Save the correction").click();
  await expect(page.getByText("Count on #1 corrected. The decision is unchanged.")).toBeVisible();
  expect(sent.map((x) => x.body["expected"])).toEqual([12, 14]);
});

test("a decision by consensus has no count to correct", async ({ page }) => {
  await patch(page, (json) => decided(json, "1", "recommended"));
  await openNote(page, "1");
  await expect(step(page, "1").getByRole("button")).toHaveText(["Reopen"]);
});

test("a record that arrives while a count is half typed keeps it, and one that closes the vote takes the form away", async ({ page }) => {
  let now = 0;
  await patch(page, (json) => {
    if (now < 2) voteOpen(json, "1");
    if (now === 1) proposal(json, "1").comments.push({ id: 900, by: "Wren Ashby", createdAt: "2026-12-22T10:00:00Z", body: "One more." });
  });
  await mockWrites(page);
  await openNote(page, "1");
  await button(page, "1", "Recommended").click();
  await field(page, "1", "Yes").fill("7");
  await note(page, "7").locator(".note-head").click();
  now = 1;
  await button(page, "7", "Open the vote").click();
  await expect(note(page, "1")).toContainText("One more.");
  await expect(field(page, "1", "Yes")).toHaveValue("7");
  now = 2;
  await button(page, "7", "Open the vote").click();
  await expect(button(page, "1", "Open the vote")).toBeVisible();
  await expect(field(page, "1", "Yes")).toHaveCount(0);
  now = 0;
  await button(page, "7", "Open the vote").click();
  await expect(button(page, "1", "Recommended")).toBeVisible(); // not the old form back again
  await expect(field(page, "1", "Yes")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test("the result form fits 360 px and its buttons are finger-sized", async ({ page }) => {
    await patch(page, (json) => voteOpen(json, "1"));
    await openNote(page, "1");
    await button(page, "1", "Recommended").tap();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    for (const b of await step(page, "1").getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
  test("every other form and the longest record fit 360 px", async ({ page }) => {
    await patch(page, (json) => {
      voteOpen(json, "1");
      counted(json, "7", { corrections: [fixed(12, 6, 3)] });
    });
    await openNote(page, "1");
    await note(page, "7").locator(".note-head").tap();
    for (const [id, name] of [
      ["1", "Hold over"],
      ["1", "Close the vote"],
      ["7", "Reopen"],
      ["7", "Correct the record"],
    ] as const) {
      await button(page, id, name).tap();
      await expect(button(page, id, "Back")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      for (const b of await step(page, id).getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await button(page, id, "Back").tap();
      await expect(button(page, id, name)).toBeFocused();
    }
  });
});

/** An amendment's row in the note of #`parent`. */
const row = (page: Page, parent: string, id: string) => note(page, parent).locator(`[data-amendment="${id}"]`);
const amends = (json: any, id: string, parentId: string, depth = 1) =>
  Object.assign(proposal(json, id), { parentId, depth, status: "pending" });
const folds = (sent: Array<{ path: string; body: Record<string, any> }>) => sent.filter((s) => s.path.endsWith("/fold"));

test("adopting an amendment folds it in at once, and one line says both", async ({ page }) => {
  let sent: Awaited<ReturnType<typeof mockWrites>> = [];
  await patch(page, (json) => {
    amends(json, "1", "2");
    voteOpen(json, "1").revision = 3;
    if (statuses(sent).length) decided(json, "1", "adopted");
    if (folds(sent).length) proposal(json, "1").state = "folded";
  });
  sent = await mockWrites(page);
  await openNote(page, "2");
  await expect(row(page, "2", "1")).toContainText("Vote open since 20 Dec 2026.");
  await button(page, "1", "Adopted").click();
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Adopted, by consensus. #2 now reads as amended.")).toBeVisible();
  await expect(row(page, "2", "1")).toHaveCount(0);
  await expect(button(page, "2", "Open the vote")).toBeVisible();
  await expect(note(page, "2").locator(".note-head")).toBeFocused();
  expect(sent.map((s) => s.path)).toEqual(["/api/status", "/api/proposal/1/fold"]);
  expect(statuses(sent)[0]).toMatchObject({ number: 1, status: "adopted", expectedRev: 3, consensus: true });
  expect(folds(sent)[0]!.body).toEqual({ set: "birthday-party", expectedRev: 3, date: await todayHere(page) });
});

test("folding an amendment in does not mark the proposal's new wording as news to the chair who folded it", async ({ page }) => {
  const owner = createHash("sha256").update("e2e@example.org").digest("hex");
  const key = `librecanon:activity:${owner}:birthday-party:5`; // #2 is number 5
  await page.addInitScript((k) => localStorage.setItem(k, JSON.stringify({ wording: 1 })), key);
  await patch(page, (json) => {
    amends(json, "1", "2");
    voteOpen(json, "1");
  });
  await mockWrites(page, [{ path: "/api/proposal/1/fold", json: { ok: true, parent: "2", revision: 4 } }]);
  await openNote(page, "2");
  await button(page, "1", "Adopted").click();
  await button(page, "1", "By consensus").click();
  await expect.poll(() => page.evaluate((k) => JSON.parse(localStorage.getItem(k)!).wording, key)).toBe(4);
});

test("an amendment adopted but not folded says so, and Fold in finishes it without a second result", async ({ page }) => {
  let sent: Awaited<ReturnType<typeof mockWrites>> = [];
  await patch(page, (json) => {
    amends(json, "1", "2");
    voteOpen(json, "1");
    if (statuses(sent).length) decided(json, "1", "adopted");
    if (folds(sent).length > 1) proposal(json, "1").state = "folded";
  });
  sent = await mockWrites(page, [{ path: "/api/proposal/1/fold", status: 409, json: { error: "stale-revision" }, times: 1 }]);
  await openNote(page, "2");
  await button(page, "1", "Adopted").click();
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Adopted. It is not folded into #2 yet.")).toBeVisible();
  await expect(step(page, "1").getByRole("alert")).toHaveText(
    "Its wording changed since this page was read. Read it again, then fold it in.",
  );
  await expect(row(page, "2", "1")).toContainText("Not yet folded into #2, so the text does not show it.");
  await expect(step(page, "1").getByRole("button")).toHaveText(["Fold in", "Reopen"]);
  await expect(step(page, "2")).toContainText("Fold #1 in first: it is adopted and not yet part of this wording.");
  await expect(step(page, "2").getByRole("button")).toHaveCount(0);
  await button(page, "1", "Fold in").click();
  await expect(page.getByText("#1 folded into #2.")).toBeVisible();
  await expect(row(page, "2", "1")).toHaveCount(0);
  expect(statuses(sent)).toHaveLength(1);
  expect(folds(sent)).toHaveLength(2);
});

test("no fold is sent for an adoption that had no answer", async ({ page }) => {
  await patch(page, (json) => {
    amends(json, "1", "2");
    voteOpen(json, "1");
  });
  const sent = await mockWrites(page, [{ path: "/api/status", status: 502, json: {} }]);
  await openNote(page, "2");
  await button(page, "1", "Adopted").click();
  await button(page, "1", "By consensus").click();
  await expect(step(page, "1").getByRole("button", { name: "Check the record" })).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(["/api/status"]);
});

test("a fold with no answer is not said to have failed", async ({ page }) => {
  let sent: Awaited<ReturnType<typeof mockWrites>> = [];
  await patch(page, (json) => {
    amends(json, "1", "2");
    voteOpen(json, "1");
    if (statuses(sent).length) decided(json, "1", "adopted");
  });
  sent = await mockWrites(page, [{ path: "/api/proposal/1/fold", status: 502, json: {} }]);
  await openNote(page, "2");
  await button(page, "1", "Adopted").click();
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Adopted, by consensus.", { exact: true })).toBeVisible();
  await expect(step(page, "1").getByRole("button", { name: "Check the record" })).toBeVisible();
  await expect(button(page, "1", "Fold in")).toBeDisabled();
});

test("Decide first leads to the amendment's row; one held over does not block", async ({ page }) => {
  await patch(page, (json) => {
    amends(json, "1", "2");
    amends(json, "7", "2").stateHistory = [{ event: "held-over", to: "2999-01-03", by: "C", date: "2026-12-20", note: "waiting" }];
  });
  await openNote(page, "2");
  await expect(note(page, "2")).toContainText("2 amendments to decide");
  await expect(step(page, "2")).toContainText("Decide #1 first: it changes this proposal.");
  await step(page, "2").getByRole("link", { name: "#1" }).click();
  await expect(row(page, "2", "1")).toBeFocused();
  await expect(page).toHaveURL(/\/text$/);
  await expect(row(page, "2", "7")).toContainText("Held over until 3 Jan 2999: waiting.");
});

test("a proposal whose only amendment is held over can go to its vote", async ({ page }) => {
  await patch(page, (json) => {
    amends(json, "7", "2").stateHistory = [{ event: "held-over", to: "2999-01-03", by: "C", date: "2026-12-20", note: "waiting" }];
  });
  await openNote(page, "2");
  await expect(button(page, "2", "Open the vote")).toBeVisible();
});

test("a rejected amendment stays in the note with Reopen, and one on an amendment has its own step", async ({ page }) => {
  await patch(page, (json) => {
    amends(json, "1", "2");
    decided(json, "1", "rejected");
    amends(json, "7", "2");
    amends(json, "9", "7", 2);
  });
  await openNote(page, "2");
  await expect(note(page, "2")).toContainText(/#7: \S/);
  await expect(row(page, "2", "1")).toContainText("Rejected, by consensus. Decided 20 Dec 2026.");
  await expect(step(page, "1").getByRole("button")).toHaveText(["Reopen"]);
  await expect(row(page, "2", "7").locator('[data-amendment="9"]')).toBeVisible();
  await expect(button(page, "9", "Open the vote")).toBeVisible();
  await expect(step(page, "7")).toContainText("Decide #9 first");
});

test("reopening an amendment below a decided proposal says what else reopens, and sends it", async ({ page }) => {
  await patch(page, (json) => {
    decided(json, "2", "recommended");
    amends(json, "1", "2");
    decided(json, "1", "rejected").statusHistory[0].id = "8";
  });
  const sent = await mockWrites(page);
  await openNote(page, "2");
  await button(page, "1", "Reopen").click();
  await expect(step(page, "1")).toContainText("Taking this up reopens #2, which is decided.");
  await field(page, "1", "Why reopen it?").fill("Miscounted");
  await button(page, "1", "Reopen").click();
  await expect.poll(() => statuses(sent)).toHaveLength(1);
  expect(statuses(sent)[0]).toMatchObject({ number: 1, reconsidersEventId: 8, note: "Miscounted", reopens: [9] });
});

test("taking up an amendment whose parent was decided meanwhile says what reopens before it is sent again", async ({ page }) => {
  let parent = "";
  await patch(page, (json) => {
    if (parent) decided(json, "2", "recommended").statusHistory[0].id = parent;
    amends(json, "1", "2");
  });
  const sent = await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "parent-decided" }, times: 1 }]);
  await openNote(page, "2");
  await expect(step(page, "1")).not.toContainText("Taking this up reopens");
  parent = "9";
  await button(page, "1", "Open the vote").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText(
    "What opening this vote reopens has changed. Check it, then open the vote again.",
  );
  await expect(step(page, "1")).toContainText("Taking this up reopens #2, which is decided.");
  await button(page, "1", "Open the vote").click();
  await expect.poll(() => statuses(sent)).toHaveLength(2);
  expect(statuses(sent)[0]).toMatchObject({ event: "consider", number: 1, reopens: [] });
  expect(statuses(sent)[1]).toMatchObject({ event: "consider", number: 1, reopens: [9], note: "To take up #1." });
  await expect(page.getByRole("status").filter({ hasText: "The vote on #1 is open." })).toContainText("#2 is open again too.");
});

test("a reopening refused because the decision above it was replaced keeps the reason and sends the new list", async ({ page }) => {
  let parent = "9";
  await patch(page, (json) => {
    decided(json, "2", "recommended").statusHistory[0].id = parent;
    amends(json, "1", "2");
    decided(json, "1", "rejected").statusHistory[0].id = "8";
  });
  const sent = await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "reopen-changed" }, times: 1 }]);
  await openNote(page, "2");
  await button(page, "1", "Reopen").click();
  await field(page, "1", "Why reopen it?").fill("Miscounted");
  parent = "12";
  await button(page, "1", "Reopen").click();
  await expect(step(page, "1").getByRole("alert")).toHaveText("What this reopens has changed. Read it again, then reopen.");
  await expect(field(page, "1", "Why reopen it?")).toHaveValue("Miscounted");
  await button(page, "1", "Reopen").click();
  await expect.poll(() => statuses(sent)).toHaveLength(2);
  expect(statuses(sent).map((b) => b["reopens"])).toEqual([[9], [12]]);
  expect(statuses(sent)[1]).toMatchObject({ note: "Miscounted", reconsidersEventId: 8 });
});

test("a set with no result for amendments says so on the row", async ({ page }) => {
  await patch(page, (json) => {
    amends(json, "1", "2");
    voteOpen(json, "1");
    const { config } = birthdayParty(json);
    config.statuses = config.statuses.filter((s: any) => !s.decided || !s.applies_to.includes("amendment"));
  });
  await openNote(page, "2");
  await expect(step(page, "1")).toContainText("This set has no result to record for this kind of proposal.");
});

test("a member reads an amendment's record in the note and gets no step", async ({ page }) => {
  await patch(page, (json) => {
    amends(json, "1", "2");
    decided(json, "1", "adopted");
  });
  await signIn(page, MEMBER);
  await toText(page);
  await note(page, "2").getByRole("link", { name: "#1 adopted, not yet folded" }).click();
  await expect(row(page, "2", "1")).toBeFocused();
  await expect(row(page, "2", "1")).toContainText("Adopted, by consensus. Decided 20 Dec 2026.");
  await expect(note(page, "2").locator("[data-step]")).toHaveCount(0);
});

test("the rows of amendments fit at 360 px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await patch(page, (json) => {
    amends(json, "7", "2");
    amends(json, "9", "7", 2);
    voteOpen(json, "9");
  });
  await openNote(page, "2");
  await button(page, "9", "Adopted").click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("someone who records results but is not the chair adopts an amendment without folding it, and is told who does", async ({ page }) => {
  let sent: Awaited<ReturnType<typeof mockWrites>> = [];
  await patch(page, (json) => {
    birthdayParty(json).config.statuses.find((s: any) => s.id === "adopted").roles = ["member", "chair"];
    amends(json, "1", "2");
    voteOpen(json, "1");
    if (statuses(sent).length) decided(json, "1", "adopted");
  });
  sent = await mockWrites(page);
  await openNote(page, "2", MEMBER);
  await button(page, "1", "Adopted").click();
  await button(page, "1", "By consensus").click();
  await expect(page.getByText("#1 recorded as Adopted, by consensus. The chair still has to fold it into #2.")).toBeVisible();
  await expect(row(page, "2", "1")).toContainText("Not yet folded into #2");
  expect(sent.map((s) => s.path)).toEqual(["/api/status"]);
});

test("opening a vote that reopens a decision says what that decision's reopening drops", async ({ page }) => {
  await patch(page, (json) => {
    decided(json, "2", "recommended").placementHistory = [
      {
        id: "1",
        decision: "9",
        question: "Remove it",
        placement: "cut",
        carried: true,
        boundRev: 1,
        by: "Chris Chair",
        date: "2026-12-21",
        consensus: true,
      },
    ];
    amends(json, "1", "2");
  });
  await openNote(page, "2");
  await expect(button(page, "1", "Open the vote")).toBeVisible();
  await expect(step(page, "1")).toContainText("Taking this up reopens #2, which is decided.");
  await expect(step(page, "1")).toContainText(/Reopening #2 drops .+\. Record what still applies again after the new decision\./);
});

for (const [error, words] of [
  ["open-amendments", "An amendment to it is still to be decided or folded in. Settle that one first."],
  [
    "fold-conflict",
    "Its change overlaps with a later change to the proposal it amends. Reopen it, close the vote, revise it, then decide it again.",
  ],
] as const)
  test(`a fold refused as ${error} says what to do`, async ({ page }) => {
    await patch(page, (json) => {
      amends(json, "1", "2");
      decided(json, "1", "adopted");
    });
    await mockWrites(page, [{ path: "/api/proposal/1/fold", status: 409, json: { error } }]);
    await openNote(page, "2");
    await button(page, "1", "Fold in").click();
    await expect(step(page, "1").getByRole("alert")).toHaveText(words);
  });

test("a correction whose answer was lost is found on the record, and its form is not left to be sent again", async ({ page }) => {
  let saved = false;
  await patch(page, (json) => counted(json, "1", saved ? { corrections: [fixed(12, 6, 3)] } : {}));
  await page.route("**/api/proposal/1/correction", (route) => ((saved = true), route.abort()));
  await openNote(page, "1");
  await button(page, "1", "Correct the record").click();
  await field(page, "1", "Yes").fill("6");
  await field(page, "1", "No").fill("3");
  await field(page, "1", "Why?").fill("miscopied");
  await field(page, "1", "Where the right count is recorded").fill("minutes");
  await button(page, "1", "Save the correction").click();
  await button(page, "1", "Check the record").click();
  await expect(note(page, "1")).toContainText("6 yes, 3 no, 0 abstain · count corrected");
  await expect(field(page, "1", "Why?")).toHaveCount(0);
  await expect(button(page, "1", "Correct the record")).toBeEnabled();
});

test("a hold whose day has passed is history, and the amendment is to decide again", async ({ page }) => {
  await patch(page, (json) => {
    amends(json, "7", "2").stateHistory = [{ event: "held-over", to: "2026-12-21", by: "C", date: "2026-12-20", note: "waiting" }];
  });
  await openNote(page, "2");
  await expect(row(page, "2", "7")).toContainText("Back on the list since 21 Dec 2026.");
  await expect(row(page, "2", "7")).not.toContainText("Earlier: Held over");
  await expect(row(page, "2", "7").locator(".chip")).toHaveCount(0);
  await expect(step(page, "2")).toContainText("Decide #7 first");
});

test("an amendment that changes only another document names it beside its buttons", async ({ page }) => {
  let title = "";
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const other = structuredClone(set.documents[0]);
    Object.assign(other, { id: "rules", title: "Convention Rules" });
    set.documents.push(other);
    set.config.documents.push({ ...set.config.documents[0], id: "rules", title: "Convention Rules" });
    const p = amends(json, "1", "2");
    title = p.title;
    p.edits = { ...proposal(json, "2").edits, rules: [[0, 1, ["# New Rules"]]] };
  });
  await openNote(page, "2");
  await expect(row(page, "2", "1").locator("p").first()).toContainText(`${title}. Changes Convention Rules.`);
});

test("an amendment that changes this document and another shows its words and names the other", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.documents.push(Object.assign(structuredClone(set.documents[0]), { id: "rules", title: "Convention Rules" }));
    set.config.documents.push({ ...set.config.documents[0], id: "rules", title: "Convention Rules" });
    const p = amends(json, "1", "2");
    p.edits = { ...p.edits, rules: [[0, 1, ["# New Rules"]]] };
  });
  await openNote(page, "2");
  const words = row(page, "2", "1").locator("p").first();
  await expect(words.locator("ins").first()).toBeVisible();
  await expect(words).toContainText("Also changes Convention Rules.");
  // The words stand in their sentence: something unchanged is drawn around the change.
  const unchanged = await words.evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("ins, del, .id, .chip").forEach((n) => n.remove());
    return copy.textContent!.replace("Also changes Convention Rules.", "").trim();
  });
  expect(unchanged).not.toBe("");
});

test("on the full record, a lost answer is checked and focus returns to the step", async ({ page }) => {
  let open = false;
  await patch(page, (json) => open && voteOpen(json, "1"));
  await signIn(page, CHAIR);
  await page.route("**/api/status", (route) => ((open = true), route.abort()));
  await page.goto("/#/birthday-party/p/1");
  const here = page.locator('.zone [data-step="1"]');
  await here.getByRole("button", { name: "Open the vote" }).click();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(here.getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
  await expect(here).toBeFocused();
});

test("while the step is offered nothing is gold for the chair: the step has none and Comment is quiet", async ({ page }) => {
  await patch(page, (json) => voteOpen(json, "1"));
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/1");
  const here = page.locator('.zone [data-step="1"]');
  await expect(here.getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
  const gold = page.locator(".btn.is-primary").filter({ visible: true });
  const comment = page.getByRole("complementary", { name: "Actions and history" }).getByRole("button", { name: "Comment", exact: true });
  await expect(comment).toBeVisible();
  await expect(gold).toHaveCount(0);
  // Typing a comment is a thing to do here, for the chair too.
  await page.getByLabel("Add a comment").fill("A thought.");
  await expect(gold).toHaveText(["Post comment"]);
  await page.getByLabel("Add a comment").fill("");
  await page.getByLabel("Add a comment").blur(); // the bar is out of the way while a field has the focus
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator(".action-bar").getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  await expect(gold).toHaveCount(0);
});

test("a member's Comment stays gold", async ({ page }) => {
  await patch(page, (json) => voteOpen(json, "1"));
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/1");
  const gold = page.locator(".btn.is-primary").filter({ visible: true });
  await expect(gold).toHaveText(["Comment"]);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator(".action-bar .btn.is-primary")).toHaveText(["Comment"]);
});

test("the date and ballot name of one set's results are not offered in another", async ({ page }) => {
  await patch(page, (json) => {
    voteOpen(json, "1");
    const other = json.sets.find((s: any) => s.id === "lp-national").proposals.find((p: any) => p.id === "4");
    Object.assign(other, {
      locked: true,
      considerationHistory: [{ id: "2", action: "begin", boundRev: 1, by: "Chris Chair", date: "2026-12-20" }],
    });
  });
  await mockWrites(page);
  await openNote(page, "1", { ...CHAIR, roles: { ...CHAIR.roles, "lp-national": "chair" } });
  await button(page, "1", "Recommended").click();
  await field(page, "1", "Decided at or by").fill("December email ballot");
  await button(page, "1", "Without objection").click();
  await expect(page.getByText("#1 recorded as Recommended, without objection.")).toBeVisible();
  await page.evaluate(() => (location.hash = "#/lp-national/text"));
  await note(page, "4").locator(".note-head").click();
  await button(page, "4", "Keep").click();
  await expect(field(page, "4", "Decided at or by")).toHaveValue("");
  await expect(note(page, "4").getByRole("button", { name: /^Same as the last one/ })).toHaveCount(0);
});

/** #1 amends #2, and no longer fits it as it now reads. */
const misfits = (json: any) => {
  amends(json, "1", "2");
  proposal(json, "1").behind = { onto: "2", result: "conflict", written: {} };
};

test("an amendment that no longer fits is not offered for adoption, and the note says why", async ({ page }) => {
  await patch(page, (json) => {
    misfits(json);
    voteOpen(json, "1");
  });
  await mockWrites(page);
  await openNote(page, "2");
  await expect(step(page, "1")).toContainText("It no longer fits #2 as #2 now reads, so it can’t be adopted as written.");
  await expect(button(page, "1", "Rejected")).toBeVisible();
  await expect(button(page, "1", "Adopted")).toHaveCount(0);
});

test("adopted already, one that no longer fits has no Fold in and the proposal says to reopen it", async ({ page }) => {
  await patch(page, (json) => {
    misfits(json);
    decided(json, "1", "adopted");
  });
  await mockWrites(page);
  await openNote(page, "2");
  await expect(step(page, "1").getByRole("button")).toHaveText(["Reopen"]);
  await expect(step(page, "2")).toContainText("#1 is adopted but no longer fits #2 as #2 now reads. Reopen it first.");
  await expect(step(page, "2").getByRole("button")).toHaveCount(0);
});

// #219: the day a chair records is the instance's, whatever the chair's own zone (SPEC §5 Dates).
test("two chairs in different zones record the instance's day for the same moment", async ({ browser }) => {
  for (const timezoneId of ["Europe/London", "America/Los_Angeles"]) {
    const context = await browser.newContext({ timezoneId });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date("2026-12-10T03:40:00Z")); // 03:40 on 10 Dec in London, 19:40 on 9 Dec in Los Angeles
    await patch(page, (json) => {
      json.organization = { ...json.organization, timeZone: "America/Los_Angeles" };
      voteOpen(json, "2");
    });
    const sent = await mockWrites(page);
    await openNote(page, "1");
    await button(page, "1", "Open the vote").click();
    await expect(page.getByText("The vote on #1 is open. Its wording is frozen until you record the result.")).toBeVisible();
    expect(statuses(sent)).toEqual([
      { set: "birthday-party", number: 1, event: "consider", expectedRev: 1, date: "2026-12-09", reopens: [] },
    ]);
    await note(page, "2").locator(".note-head").click();
    await button(page, "2", "Recommended").click();
    await expect(step(page, "2").getByLabel("Decided on")).toHaveValue("2026-12-09");
    await button(page, "2", "By consensus").click();
    await expect.poll(() => statuses(sent).length).toBe(2);
    expect(statuses(sent)[1]).toMatchObject({ status: "recommended", date: "2026-12-09" });
    await context.close();
  }
});
