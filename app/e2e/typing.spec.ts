import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { applyEdits } from "../core/edit/draft";
import { birthdayParty, mockWrites, patch, pressEnterMid, proposal, selectSentence, signIn, voteOpenOn, noteRow } from "./helpers";

// Slice 1 of two-verbs, writing (SPEC §9): a sentence is changed by typing on it.
const DEBT = "No one may commit the Party to a debt above one thousand dollars that the budget does not provide for.";
const MEMBER = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const CHAIR = { name: "Jeanne Sato", roles: { "birthday-party": "chair" } };

const field = (page: Page) => page.getByRole("textbox", { name: "Wording of this paragraph" });
const card = (page: Page) => page.getByRole("region", { name: "Your change" });
const paragraph = (page: Page, text: string) => page.locator(".doc p[data-para]", { hasText: text });
const note = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const toText = async (page: Page) => {
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
};
const retype = async (page: Page, from: string, to: string) => field(page).fill((await field(page).inputValue()).replace(from, to));
const changeOwn = async (page: Page, id: string) => {
  await note(page, id).locator(".note-head").click();
  await note(page, id).getByRole("button", { name: "Change the wording" }).click();
};
const snap = JSON.parse(readFileSync("public/data/snapshot.json", "utf8"));
/** Someone else files #Z on the debt sentence once `file()` is called; every read after that has it. */
const filedMeanwhile = async (page: Page) => {
  let on = false;
  await patch(page, (json) => {
    if (!on) return;
    json.revision += 1;
    const set = birthdayParty(json);
    const at = set.documents[0].base.text.split("\n").indexOf(DEBT);
    set.proposals.push({
      ...proposal(json, "1"),
      id: "Z",
      number: 99,
      edits: { bylaws: [[at, at + 1, ["No one may commit the Party to any debt.\n"]]] },
    });
  });
  return () => (on = true);
};
/** How many lines of the sent text differ from proposal `id`'s own wording. */
const linesChanged = (id: string, body: Record<string, unknown>) => {
  const before = applyEdits(birthdayParty(snap).documents[0].base.text, proposal(snap, id).edits.bylaws).split("\n");
  const after = (body["changes"] as Array<{ text: string }>)[0]!.text.split("\n");
  expect(after).toHaveLength(before.length);
  return after.filter((l, i) => l !== before[i]).length;
};

test("typing sends nothing, and Propose sends one proposal", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await toText(page);
  await paragraph(page, DEBT).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(DEBT);
  await expect(page.getByText("You are typing on the adopted wording.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Propose" })).toBeDisabled();
  await retype(page, "one thousand", "two thousand");
  await expect(card(page).locator("ins")).toContainText("two");
  expect(sent).toHaveLength(0);
  const shown = (await card(page).locator("p", { hasText: "Title:" }).innerText()).replace(/^Title:\s*|\s*Change$/g, "");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(page.getByText("Proposed as #A.")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await expect(page.locator(".doc p[data-para]", { hasText: DEBT }).locator("+ .para-tools").getByRole("button").first()).toBeFocused();
  expect(sent.map((s) => s.path)).toEqual(["/api/propose"]);
  expect(sent[0]!.body).toMatchObject({ set: "birthday-party", title: shown, sections: [], changes: [{ doc: "bylaws" }] });
});

test("the card sits under the field, in the text column", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  const above = (await field(page).boundingBox())!;
  const below = (await card(page).boundingBox())!;
  expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
  expect(Math.abs(below.x - above.x)).toBeLessThan(2);
});

test("a reason typed in the card is filed as the justification", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page)
    .getByLabel(/^Why\?/)
    .fill("Prices rose.");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["sections"]).toEqual([{ heading: "Justification", text: "Prices rose." }]);
});

test("words that collide with open proposals are named before Propose", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await page.getByRole("button", { name: "3 proposed versions" }).first().waitFor();
  const text = "at least thirty days before the convention, and in any other manner";
  await paragraph(page, "announce each nominating convention").locator("+ .para-tools").getByRole("button").first().press("Enter");
  await retype(page, text, text.replace("thirty", "seventy"));
  await expect(card(page)).toContainText("This conflicts with #4.2 and #4.3.");
});

test("dragging over words, or following a link, starts no draft", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  const line = page.locator(".doc .line", { hasText: DEBT });
  await line.scrollIntoViewIfNeeded();
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 8, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator(".selection-menu")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await note(page, "7").locator(".note-head").click();
  await (await noteRow(note(page, "7"), "Open proposal", "link")).click();
  await expect(page).toHaveURL(/\/p\/7$/);
  await page.goBack();
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(field(page)).toHaveCount(0);
});

test("words left unsent stay put until they are proposed or discarded", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await paragraph(page, DEBT).click();
  // A reason alone is work too.
  await card(page)
    .getByLabel(/^Why\?/)
    .fill("Prices rose.");
  await paragraph(page, "A quorum of the Executive Committee").click();
  await expect(page.getByText("Propose or discard your change first.")).toBeVisible();
  await expect(card(page).getByLabel(/^Why\?/)).toHaveValue("Prices rose.");
  await expect(field(page)).toHaveValue(DEBT);
});

test("a click on another person's changed words types on them, and on contested words opens the note", async ({ page }) => {
  await signIn(page, CHAIR);
  await toText(page);
  await page.locator('.doc ins[data-owners="7"]').first().click();
  await expect(page.getByText("You are typing on Wren Ashby's wording in #7.")).toBeVisible();
  await expect(field(page)).toBeFocused();
  const contested = page.locator(".doc .contested").first();
  const owner = (await contested.getAttribute("data-owners"))!.split(" ")[0]!;
  await contested.click();
  await expect(note(page, owner).locator(".note-head")).toHaveAttribute("aria-expanded", "true");
  await expect(field(page)).toHaveCount(0);
  await page.getByRole("button", { name: "3 proposed versions" }).first().click();
  // Each version line is one proposal's own wording, so it is typed on like any other.
  await page.locator(".doc .version ins").first().click();
  await expect(field(page)).toBeFocused();
  await expect(page.getByText(/^You are typing on .+ wording in #/)).toBeVisible();
});

test("a text that changed underneath keeps the words and holds Propose back", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page, [{ path: "/api/propose", status: 409, json: { error: "stale-base" } }]);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(card(page).getByRole("alert")).toContainText("Your text is kept");
  await expect(field(page)).toHaveValue(/two thousand/);
  await expect(card(page).getByRole("button", { name: "Propose" })).toBeDisabled();
  // Reloading, as the card says, lists the words above the text.
  await patch(page, (json) => {
    birthdayParty(json).documents[0].base.sha = "0".repeat(64);
  });
  await page.reload();
  const kept = page.getByRole("textbox", { name: /before it changed/ });
  await expect(kept).toHaveValue(/two thousand/);
  await page.getByRole("button", { name: "Discard these words" }).click();
  await expect(kept).toHaveCount(0);
});

test("pressing Propose again after a lost answer sends the same filing key", async ({ page }) => {
  await signIn(page, MEMBER);
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/propose", (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) return route.abort("failed");
    return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(card(page).getByRole("alert")).toContainText("could not be confirmed");
  await expect(field(page)).toHaveValue(/two thousand/);
  await expect(card(page).getByRole("button", { name: "Propose" })).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(card(page).getByRole("button", { name: "Propose" })).toBeEnabled();
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(page.getByText("Proposed as #A.")).toBeVisible();
  expect(bodies[0]!["filingKey"]).toMatch(/^[0-9a-f-]{36}$/);
  expect(bodies[1]).toEqual(bodies[0]);
});

test("after a sign-out the words stay, and nothing is sent", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page, [{ path: "/api/propose", status: 401, json: { error: "signed-out" } }]);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(card(page).getByText("You are signed out.")).toBeVisible();
  await expect(field(page)).toHaveValue(/two thousand/);
  await expect(card(page).getByRole("button", { name: "Propose" })).toBeDisabled();
  expect(sent).toHaveLength(1);
});

test("another account with the same name keeps its words when the Worker refuses", async ({ page }) => {
  await signIn(page, { ...MEMBER, email: "other@example.org" });
  await mockWrites(page, [{ path: "/api/proposal/15/edit", status: 403, json: { error: "forbidden" } }]);
  await toText(page);
  await changeOwn(page, "7");
  await field(page).press("End");
  await field(page).pressSequentially(" Always.");
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(card(page).getByRole("alert")).toBeVisible();
  await expect(field(page)).toHaveValue(/ Always\.$/);
});

test("typed words survive a reload, carry into the full editor, and belong to one person", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await page.reload();
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  await paragraph(page, DEBT).click();
  await expect(field(page)).toHaveValue(/two thousand/);
  await card(page).getByRole("button", { name: "Open in the full editor" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  await expect(editor.getByRole("textbox", { name: /^Your wording/ })).toHaveValue(/two thousand/);
  await signIn(page, { ...MEMBER, name: "Someone Else", email: "other@example.org" });
  await page.reload();
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  await paragraph(page, DEBT).click();
  await expect(field(page)).toHaveValue(DEBT);
});

test("the keyboard alone changes a paragraph", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await toText(page);
  const button = page.locator(".doc p[data-para]", { hasText: DEBT }).locator("+ .para-tools").getByRole("button");
  await button.first().focus();
  await expect(button.first()).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type(" Ever.");
  await card(page).getByRole("button", { name: "Propose" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => sent.length).toBe(1);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a tap offers Change, and the change is proposed by tap", async ({ page }) => {
    await signIn(page, MEMBER);
    const sent = await mockWrites(page);
    await toText(page);
    await paragraph(page, DEBT).tap();
    await expect(field(page)).toHaveCount(0);
    const change = page.getByRole("button", { name: "Change", exact: true });
    expect((await change.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await change.tap();
    await expect(field(page)).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await retype(page, "one thousand", "two thousand");
    await card(page).getByRole("button", { name: "Propose" }).tap();
    await expect.poll(() => sent.length).toBe(1);
  });

  test("a tap on one's own changed words opens the note", async ({ page }) => {
    await signIn(page, MEMBER);
    await toText(page);
    await page.locator('.doc ins[data-owners="7"]').first().tap();
    await expect(note(page, "7").getByRole("button", { name: "Change the wording" })).toBeVisible();
    await expect(field(page)).toHaveCount(0);
  });
});

test("an author saves their own wording on the paragraph", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await note(page, "7").getByRole("button", { name: "Change the wording" }).click();
  await expect(page.getByText("You are typing on your wording in #7.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Record as agreed wording" })).toHaveCount(0);
  await field(page).press("End");
  // Before the full stop: a second sentence would be a second line (SPEC §4).
  await field(page).press("ArrowLeft");
  await field(page).pressSequentially(" at all");
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved #7.")).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(["/api/proposal/15/edit"]);
  expect(sent[0]!.body).toMatchObject({ set: "birthday-party", expectedRev: 1 });
  expect(linesChanged("7", sent[0]!.body)).toBe(1);
  await expect(note(page, "7").locator(".note-head")).toBeFocused();
});

test("an author whose wording has an amendment under consideration proposes an amendment instead", async ({ page }) => {
  await signIn(page, MEMBER);
  await patch(page, (json) => voteOpenOn(json, "9", "7"));
  const sent = await mockWrites(page);
  await toText(page);
  await changeOwn(page, "7");
  await field(page).press("End");
  await field(page).press("ArrowLeft");
  await field(page).pressSequentially(" at all");
  await expect(card(page).getByRole("button", { name: "Save" })).toHaveCount(0);
  await card(page).getByRole("button", { name: "Propose as an amendment" }).click();
  await expect.poll(() => sent.map((s) => s.path)).toEqual(["/api/propose"]);
  expect(sent[0]!.body).toMatchObject({ parent: 15 });
});

for (const reload of [false, true])
  test(`words typed before the vote on an amendment opened can go as one${reload ? ", also after a reload" : ""}`, async ({ page }) => {
    await signIn(page, MEMBER);
    let open = false;
    await patch(page, (json) => {
      if (open) voteOpenOn(json, "9", "7");
    });
    const sent = await mockWrites(page, [{ path: "/api/proposal/15/edit", status: 409, json: { error: "amendment-pending" } }]);
    await toText(page);
    await changeOwn(page, "7");
    await field(page).press("End");
    await field(page).pressSequentially(" Always.");
    await card(page).getByRole("button", { name: "Change title" }).click();
    await card(page).getByLabel("Title").fill("The proposal renamed");
    open = true;
    if (reload) {
      await page.reload();
      await changeOwn(page, "7");
    } else await card(page).getByRole("button", { name: "Save" }).click();
    await expect(card(page).getByText("The wording of #7 can’t be changed now. Your words are kept.")).toBeVisible();
    await expect(field(page)).toHaveValue(/ Always\.$/);
    await expect(card(page).getByRole("button", { name: "Save" })).toHaveCount(0);
    await expect(card(page).getByRole("button", { name: "Open in the full editor" })).toHaveCount(0);
    await card(page).getByRole("button", { name: "Propose as an amendment instead" }).click();
    await expect(page.getByText("You are typing on your wording in #7.")).toBeVisible();
    await card(page).getByRole("button", { name: "Propose as an amendment", exact: true }).click();
    await expect.poll(() => sent.at(-1)?.path).toBe("/api/propose");
    expect(sent.at(-1)!.body).toMatchObject({ parent: 15 });
    expect(sent.at(-1)!.body["title"]).not.toBe("The proposal renamed");
  });

test("an amendment to a proposal that is behind waits for its update", async ({ page }) => {
  await signIn(page, MEMBER);
  await patch(page, (json) => {
    voteOpenOn(json, "9", "7");
    proposal(json, "7").behind = { onto: "adopted", result: "rebased" };
  });
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await expect(
    note(page, "7").getByText("#7 is on an earlier text. Its author, the chair or an admin must update it before it can be amended."),
  ).toBeVisible();
  await expect(note(page, "7").getByRole("button", { name: "Change the wording" })).toHaveCount(0);
});

test("a chair records another author's wording as agreed", async ({ page }) => {
  await signIn(page, CHAIR);
  const sent = await mockWrites(page);
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await note(page, "7").getByRole("button", { name: "Change the wording" }).click();
  await expect(page.getByText("You are typing on Wren Ashby's wording in #7.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Save" })).toHaveCount(0);
  await field(page).press("End");
  await field(page).pressSequentially(" Always.");
  await card(page).getByRole("button", { name: "Record as agreed wording" }).click();
  await expect(page.getByText("Recorded: #7 now reads as the committee agreed.")).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(["/api/proposal/15/agree"]);
});

test("a proposal that changed underneath keeps the words", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page, [{ path: "/api/proposal/15/edit", status: 409, json: { error: "stale-revision" } }]);
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await note(page, "7").getByRole("button", { name: "Change the wording" }).click();
  await field(page).press("End");
  await field(page).pressSequentially(" Always.");
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(card(page).getByRole("alert")).toContainText("Someone changed this");
  await expect(field(page)).toHaveValue(/ Always\.$/);
  await expect(card(page).getByRole("button", { name: "Save" })).toBeDisabled();
});

test("wording with a blank is changed in the full editor", async ({ page }) => {
  await signIn(page, { ...MEMBER, name: "Tobias Marsh" });
  await toText(page);
  await note(page, "4.1").locator(".note-head").click();
  await note(page, "4.1").getByRole("button", { name: "Change the wording" }).click();
  await expect(page.getByRole("textbox", { name: /^Your wording/ }).first()).toBeVisible();
  await expect(field(page)).toHaveCount(0);
});

test("an author withdraws from the note", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await (await noteRow(note(page, "7"), "Withdraw proposal")).click();
  await expect(page.getByText("#7 withdrawn.")).toBeVisible();
  expect(sent[0]!.path).toBe("/api/proposal/15/withdraw");
  expect(sent[0]!.body).toMatchObject({ action: "withdraw", expectedRev: 1 });
});

test("a refused withdrawal says why in the note", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page, [{ path: "/api/proposal/15/withdraw", status: 409, json: { error: "stale-revision" } }]);
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await (await noteRow(note(page, "7"), "Withdraw proposal")).click();
  await expect(note(page, "7").getByRole("alert")).toContainText("Someone changed this");
});

test("with every proposal withdrawn the text stands alone", async ({ page }) => {
  await patch(page, (json) => {
    for (const p of birthdayParty(json).proposals) p.state = "withdrawn";
  });
  await page.goto("/#/birthday-party/text");
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(page.locator(".margin-card[data-proposal-id], .doc ins, .doc del, .doc .contested")).toHaveCount(0);
});

test("a withdrawn proposal is restored from Yours", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  await patch(page, (json) => {
    proposal(json, "7").state = "withdrawn";
  });
  await page.setViewportSize({ width: 360, height: 740 });
  await toText(page);
  const restore = page.getByRole("group", { name: "Yours" }).getByRole("button", { name: "Restore" });
  // On a phone the floating Contents button is hidden while it would lie over this list; the toolbar's own stands in.
  await expect(restore).toBeVisible();
  await expect(page.locator(".sel-btn")).toBeHidden();
  await expect(page.getByRole("button", { name: "Contents", exact: true })).toHaveCount(1);
  await restore.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ action: "restore", expectedRev: 1 });
});

/** The first Propose gets no answer; `second` answers the next one, and any later one files #A. */
const lostFirst = async (page: Page, second?: { status: number; json: unknown }) => {
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/propose", (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) return route.abort("failed");
    if (bodies.length === 2 && second) return route.fulfill(second);
    return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  return bodies;
};
const LANDED = { id: "4.5", number: 99, bodyHash: "0".repeat(64) };
const proposeAndCheck = async (page: Page) => {
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page)
    .getByLabel(/^Why\?/)
    .fill("Costs have risen.");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(card(page).getByRole("button", { name: "Propose" })).toBeEnabled();
};

test("a changed retry after a lost answer names the filing that landed", async ({ page }) => {
  await signIn(page, MEMBER);
  const bodies = await lostFirst(page, { status: 409, json: { error: "filing-key-used" } });
  await page.route("**/api/filing?**", (route) => route.fulfill({ json: { filing: LANDED } }));
  await proposeAndCheck(page);
  await retype(page, "two thousand", "three thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(card(page).getByRole("alert")).toContainText("reached the record as #4.5");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(page.getByText("Proposed as #A.")).toBeVisible();
  expect(bodies[2]!["filingKey"]).toMatch(/^[0-9a-f-]{36}$/);
  expect(bodies[2]!["filingKey"]).not.toBe(bodies[0]!["filingKey"]);
});

for (const landed of [false, true]) {
  test(`the full editor keeps the card's filing key (${landed ? "the first try landed" : "it did not"})`, async ({ page }) => {
    await signIn(page, MEMBER);
    const bodies = await lostFirst(page);
    await page.route("**/api/filing?**", (route) => route.fulfill({ json: { filing: landed ? LANDED : null } }));
    await proposeAndCheck(page);
    await card(page).getByRole("button", { name: "Open in the full editor" }).click();
    const editor = page.getByRole("region", { name: "Propose a change" });
    await editor.getByRole("button", { name: "Propose", exact: true }).click();
    if (landed) {
      await expect(editor.getByText("Your earlier try reached the record as #4.5.")).toBeVisible();
      expect(bodies).toHaveLength(1);
      await editor.getByRole("button", { name: "Propose", exact: true }).click();
    }
    await expect.poll(() => bodies.length).toBe(2);
    if (landed) expect(bodies[1]!["filingKey"]).not.toBe(bodies[0]!["filingKey"]);
    else expect(bodies[1]!["filingKey"]).toBe(bodies[0]!["filingKey"]);
  });
}

test("two tabs holding the same words send one filing key", async ({ context }) => {
  const tabs = [await context.newPage(), await context.newPage()] as const;
  const keys: unknown[] = [];
  for (const tab of tabs) {
    await signIn(tab, MEMBER);
    await tab.route("**/api/propose", (route) => {
      keys.push(route.request().postDataJSON().filingKey);
      return route.abort("failed");
    });
  }
  const [a, b] = tabs;
  await toText(a);
  await paragraph(a, DEBT).click();
  await retype(a, "one thousand", "two thousand");
  await toText(b);
  await paragraph(b, DEBT).click();
  await expect(field(b)).toHaveValue(/two thousand/);
  await card(a).getByRole("button", { name: "Propose" }).click();
  await expect.poll(() => keys.length).toBe(1);
  await card(b).getByRole("button", { name: "Propose" }).click();
  await expect.poll(() => keys.length).toBe(2);
  expect(keys[1]).toBe(keys[0]);
});

test("signing out while typing on a proposal keeps it the person's own", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page, [{ path: "/api/proposal/15/edit", status: 401, json: { error: "signed-out" } }]);
  await toText(page);
  await changeOwn(page, "7");
  await field(page).press("End");
  await field(page).pressSequentially(" Always.");
  await card(page).getByRole("button", { name: "Save" }).click();
  await expect(card(page).getByText("You are signed out.")).toBeVisible();
  await expect(page.getByText("You are typing on your wording in #7.")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Save" })).toBeDisabled();
  await expect(card(page).getByText("can no longer be changed")).toHaveCount(0);
});

test("a proposal locked underneath says so, and keeps the words", async ({ page }) => {
  await signIn(page, MEMBER);
  let locked = false;
  await patch(page, (json) => {
    if (locked) proposal(json, "7").locked = true;
  });
  await page.route("**/api/proposal/15/edit", (route) => route.abort("failed"));
  await toText(page);
  await changeOwn(page, "7");
  await field(page).press("End");
  await field(page).pressSequentially(" Always.");
  await card(page).getByRole("button", { name: "Save" }).click();
  locked = true;
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(card(page).getByText("The wording of #7 can’t be changed now. Your words are kept.")).toBeVisible();
  await expect(field(page)).toHaveValue(/ Always\.$/);
  await page.reload();
  await expect(page.getByRole("textbox", { name: /You typed this on #7/ })).toHaveValue(/ Always\./);
});

test("the full editor is off once the text has changed underneath", async ({ page }) => {
  await signIn(page, MEMBER);
  let changed = false;
  await patch(page, (json) => {
    if (!changed) return;
    const base = birthdayParty(json).documents[0].base;
    base.sha = "0".repeat(64);
    base.text += "A line added since.\n";
  });
  await lostFirst(page);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  changed = true;
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(card(page).getByText("The text this was written on has changed")).toBeVisible();
  await expect(card(page).getByRole("button", { name: "Open in the full editor" })).toBeDisabled();
});

test("a title alone is kept over a reload", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await paragraph(page, DEBT).click();
  await card(page).getByRole("button", { name: "Change title" }).click();
  await card(page).getByLabel("Title").fill("My own title");
  await page.reload();
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  await paragraph(page, DEBT).click();
  await expect(card(page).getByText("Title: My own title")).toBeVisible();
});

test("a refused restore says why, even once signed out", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page, [{ path: "/api/proposal/15/withdraw", status: 401, json: { error: "signed-out" } }]);
  await patch(page, (json) => {
    proposal(json, "7").state = "withdrawn";
  });
  await toText(page);
  await page.getByRole("group", { name: "Yours" }).getByRole("button", { name: "Restore" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "You are signed out." })).toBeVisible();
});

test("Withdraw is off while a send is unanswered", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.route("**/api/propose", () => {});
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  const withdraw = await noteRow(note(page, "7"), "Withdraw proposal");
  await expect(withdraw).toBeEnabled();
  await page.keyboard.press("Escape");
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await note(page, "7").getByRole("button", { name: "More for #7" }).click();
  await expect(withdraw).toBeDisabled();
});

test("the note of what was just proposed takes the focus", async ({ page }) => {
  await signIn(page, MEMBER);
  let filed = false;
  await patch(page, (json) => {
    if (!filed) return;
    const line = birthdayParty(json).documents[0].base.text.split("\n").indexOf(DEBT);
    const edits = { bylaws: [[line, line + 1, [DEBT.replace("one thousand", "two thousand")]]] };
    birthdayParty(json).proposals.push({ ...proposal(json, "7"), id: "A", number: 99, title: "Debt", edits });
  });
  await page.route("**/api/propose", (route) => {
    filed = true;
    return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(note(page, "A").locator(".note-head")).toBeFocused();
});

test("the sentence saying versions compete starts no field", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await page
    .getByRole("button", { name: /proposed versions/ })
    .first()
    .click();
  await page
    .locator(".doc .versions")
    .getByText(/ compete: /)
    .first()
    .click();
  await expect(field(page)).toHaveCount(0);
});

test("a note named in the link is opened once", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/text?note=7");
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  const open = note(page, "7").getByRole("button", { name: "Change the wording" });
  await expect(open).toBeVisible();
  await note(page, "7").locator(".note-head").click();
  await expect(open).toHaveCount(0);
  // Typing on that paragraph takes its notes away and brings them back.
  await page.locator('.doc p[data-para]:has(ins[data-owners="7"]) + .para-tools button').first().focus();
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeVisible();
  await card(page).getByRole("button", { name: "Discard" }).click();
  await expect(note(page, "7").locator(".note-head")).toBeVisible();
  await expect(open).toHaveCount(0);
});

for (const landed of [false, true]) {
  test(`a lost answer in the full editor is not filed twice (${landed ? "the first try landed" : "it did not"})`, async ({ page }) => {
    await signIn(page, MEMBER);
    const bodies = await lostFirst(page);
    await page.route("**/api/filing?**", (route) => route.fulfill({ json: { filing: landed ? LANDED : null } }));
    await toText(page);
    await paragraph(page, DEBT).click();
    await retype(page, "one thousand", "two thousand");
    await card(page).getByRole("button", { name: "Open in the full editor" }).click();
    const editor = page.getByRole("region", { name: "Propose a change" });
    const propose = editor.getByRole("button", { name: "Propose", exact: true });
    await editor.getByLabel("Why?").fill("Costs have risen.");
    await propose.click();
    await page.getByRole("button", { name: "Check the record" }).first().click();
    await propose.click();
    if (landed) {
      await expect(editor.getByText("Your earlier try reached the record as #4.5.")).toBeVisible();
      expect(bodies).toHaveLength(1);
      await propose.click();
    }
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies[0]!["filingKey"]).toMatch(/^[0-9a-f-]{36}$/);
    if (landed) expect(bodies[1]!["filingKey"]).not.toBe(bodies[0]!["filingKey"]);
    else expect(bodies[1]!["filingKey"]).toBe(bodies[0]!["filingKey"]);
  });
}

test("words another tab has sent are named before the full editor sends them again", async ({ context }) => {
  const [a, b] = [await context.newPage(), await context.newPage()];
  const sent: Array<Record<string, unknown>> = [];
  for (const tab of [a, b]) {
    await signIn(tab, MEMBER);
    await tab.route("**/api/propose", (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
    });
    await tab.route("**/api/filing?**", (route) => route.fulfill({ json: { filing: LANDED } }));
  }
  await toText(a);
  await paragraph(a, DEBT).click();
  await retype(a, "one thousand", "two thousand");
  await toText(b);
  await paragraph(b, DEBT).click();
  await card(a).getByRole("button", { name: "Open in the full editor" }).click();
  await card(b).getByRole("button", { name: "Propose" }).click();
  await expect(b.getByText("Proposed as #A.")).toBeVisible();
  const editor = a.getByRole("region", { name: "Propose a change" });
  await editor.getByLabel("Why?").fill("Costs have risen.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(editor.getByText("Your earlier try reached the record as #4.5.")).toBeVisible();
  expect(sent).toHaveLength(1);
});

test("nothing can be typed while the words are on their way", async ({ page }) => {
  await signIn(page, MEMBER);
  let land = () => {};
  const held = new Promise<void>((done) => (land = done));
  await page.route("**/api/propose", async (route) => {
    await held;
    await route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Propose" }).click();
  await expect(field(page)).not.toBeEditable();
  await expect(card(page).getByLabel(/^Why\?/)).not.toBeEditable();
  land();
  await expect(page.getByText("Proposed as #A.")).toBeVisible();
});

test("nothing can be typed in the full editor while the words are on their way", async ({ page }) => {
  await signIn(page, MEMBER);
  let land = () => {};
  const held = new Promise<void>((done) => (land = done));
  await page.route("**/api/propose", async (route) => {
    await held;
    await route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Open in the full editor" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  await editor.getByLabel("Why?").fill("Costs have risen.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect(editor.getByRole("textbox", { name: /^Your wording/ })).not.toBeEditable();
  await expect(editor.getByLabel("Title")).not.toBeEditable();
  await expect(editor.getByLabel("Why?")).not.toBeEditable();
  land();
  await expect(editor).toHaveCount(0);
});

test("a change of account while a send is on its way keeps the sender's filing key", async ({ page }) => {
  await signIn(page, MEMBER);
  let land = () => {};
  const held = new Promise<void>((done) => (land = done));
  const sent: Array<Record<string, unknown>> = [];
  await page.route("**/api/propose", async (route) => {
    sent.push(route.request().postDataJSON());
    await held;
    await route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Open in the full editor" }).click();
  const editor = page.getByRole("region", { name: "Propose a change" });
  await editor.getByLabel("Why?").fill("Costs have risen.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await signIn(page, { name: "Rhys Vale", email: "other@example.org", roles: MEMBER.roles });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: /signed in as rhys vale/i })).toBeVisible();
  const answered = page.waitForResponse("**/api/propose");
  land();
  await answered;
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(localStorage)
          .filter((k) => k.startsWith("librecanon/draft/"))
          .map((k) => localStorage.getItem(k))
          .join(),
      ),
    )
    .toContain(sent[0]!["filingKey"] as string);
});

test("a section a proposal adds opens in the full editor", async ({ page }) => {
  await signIn(page, CHAIR);
  await mockWrites(page);
  await toText(page);
  await changeOwn(page, "9");
  await expect(page.getByRole("textbox", { name: /^Your wording/ }).first()).toHaveValue(/Absences and Vacated Seats/);
});

test("the contents keep the section being typed in as the current one", async ({ page }) => {
  await signIn(page, MEMBER);
  await page.setViewportSize({ width: 1440, height: 900 });
  await toText(page);
  // The paragraph's own heading sits low in the window, so the one above it is what has been read.
  const title = await paragraph(page, DEBT).evaluate((p) => {
    const heading = [...document.querySelectorAll<HTMLElement>('.doc [id^="h-"]')].findLast(
      (h) => h.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING,
    )!;
    window.scrollBy(0, heading.getBoundingClientRect().top - window.innerHeight * 0.6);
    return heading.textContent!.replace(/^.*?\d+\.\s*/, "").trim();
  });
  const current = page.locator('[aria-current="location"]');
  await expect(current).not.toContainText(title);
  await paragraph(page, DEBT).click();
  await expect(field(page)).toBeFocused();
  await expect(current).toContainText(title);
});

test("Escape closes an open note and hands focus back, unless something is typed in it", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  const head = note(page, "7").locator(".note-head");
  await head.click();
  await note(page, "7").getByRole("button", { name: "Change the wording" }).focus();
  await page.keyboard.press("Escape");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  await expect(head).toBeFocused();
  await head.click();
  await note(page, "7")
    .getByRole("button", { name: /comment/i })
    .first()
    .click();
  const box = note(page, "7").getByRole("textbox").first();
  await box.fill("Half a thought");
  await page.keyboard.press("Escape");
  await expect(head).toHaveAttribute("aria-expanded", "true");
  await expect(box).toHaveValue("Half a thought");
});

test("a long title says how much of the limit it has used", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Change title" }).click();
  const title = card(page).getByRole("textbox", { name: "Title" });
  await title.fill("A larger quorum");
  await pressEnterMid(title);
  await expect(title).toHaveValue("A larger quorum");
  await title.fill("x".repeat(99));
  await expect(card(page).getByText("of 120 characters")).toHaveCount(0);
  await title.fill("x".repeat(112));
  await expect(card(page).getByText("112 of 120 characters")).toBeVisible();
  await card(page).getByRole("button", { name: "Open in the full editor" }).click();
  await expect(page.getByRole("textbox", { name: /^Your wording/ }).first()).toBeVisible();
  await expect(page.getByText("112 of 120 characters")).toBeVisible();
  // And it counts what is typed there.
  await page.getByRole("textbox", { name: "Title" }).fill("x".repeat(99));
  await expect(page.getByText("of 120 characters")).toHaveCount(0);
  await page.getByRole("textbox", { name: "Title" }).fill("x".repeat(101));
  await expect(page.getByText("101 of 120 characters")).toBeVisible();
});

test("an open change is brought into view when another is refused, and the unsent draft note links to it", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(field(page)).not.toBeInViewport();
  await page.locator(".doc p[data-para]", { hasText: "This body is called" }).click();
  await expect(page.getByText("Propose or discard your change first.")).toBeVisible();
  await expect(field(page)).toBeInViewport();
  await page.reload();
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await page.getByRole("link", { name: "1 unsent draft" }).click();
  // The link opens the draft it names, so the box stands where the paragraph was.
  await expect(field(page)).toHaveValue(/two thousand/);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toBeInViewport();
});

test("reading what was filed meanwhile keeps what was typed in the card", async ({ page }) => {
  await signIn(page, MEMBER);
  await mockWrites(page);
  const file = await filedMeanwhile(page);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  file();
  await card(page).getByRole("button", { name: "Propose", exact: true }).click();
  await card(page).getByRole("link", { name: "Read #Z" }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/p\/Z$/);
  await page.goBack();
  await expect(field(page)).toHaveValue(/two thousand/);
});

test("Propose says first that someone filed on this sentence meanwhile, and Propose anyway sends once", async ({ page }) => {
  await signIn(page, MEMBER);
  const sent = await mockWrites(page);
  const file = await filedMeanwhile(page);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  file();
  await card(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(card(page).getByRole("alert")).toContainText("#Z was filed on this sentence while you were typing.");
  await expect(card(page).getByRole("link", { name: "Read #Z" })).toHaveAttribute("href", "#/birthday-party/p/Z");
  // Pressed again, it says so again and still sends nothing.
  await card(page).getByRole("button", { name: "Propose", exact: true }).click();
  await expect(card(page).getByRole("alert")).toContainText("#Z was filed");
  expect(sent).toHaveLength(0);
  await card(page).getByRole("button", { name: "Propose anyway" }).click();
  await expect(page.getByText("Proposed as #A.")).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(["/api/propose"]);
});

test("Change title puts focus in the box with the app's title selected", async ({ page }) => {
  await signIn(page, MEMBER);
  await toText(page);
  await paragraph(page, DEBT).click();
  await retype(page, "one thousand", "two thousand");
  await card(page).getByRole("button", { name: "Change title" }).click();
  const title = card(page).getByRole("textbox", { name: "Title" });
  await expect(title).toBeFocused();
  await expect.poll(() => title.evaluate((e: HTMLTextAreaElement) => e.selectionEnd - e.selectionStart)).toBeGreaterThan(0);
  await page.keyboard.type("Mine");
  await expect(title).toHaveValue("Mine");
});

test("their own Why is shown, and sent only when changed", async ({ page }) => {
  await patch(page, (json) => void (proposal(json, "7").body = [{ heading: "Justification", text: "Old why." }]));
  const sent = await mockWrites(page);
  await signIn(page, MEMBER);
  await toText(page);
  await changeOwn(page, "7");
  await field(page).press("End");
  await field(page).pressSequentially(" Always.");
  await expect(card(page).getByText("Why: Old why.")).toBeVisible();
  await card(page).getByRole("button", { name: "Change why" }).click();
  const why = card(page).getByLabel(/^Why\?/);
  await expect(why).toHaveValue("Old why.");
  await why.fill("");
  await expect(card(page).getByText("Leaving this empty keeps the Why you have.")).toBeVisible();
  await why.fill("New why.");
  await expect(card(page).getByText("This replaces the Why you have.")).toBeVisible();
  await card(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["sections"]).toContainEqual({ heading: "Justification", text: "New why." });
});

test("Yours offers no Restore for an amendment under a withdrawn proposal", async ({ page }) => {
  await signIn(page, MEMBER);
  await patch(page, (json) => {
    proposal(json, "8").state = "withdrawn";
    Object.assign(proposal(json, "7"), { state: "withdrawn", parentId: "8", depth: 1 });
  });
  await toText(page);
  await expect(page.getByRole("group", { name: "Yours" })).toContainText("#7");
  await expect(page.getByRole("group", { name: "Yours" }).getByRole("button", { name: "Restore" })).toHaveCount(0);
});

test("the note offers no Withdraw while an amendment below has its vote open", async ({ page }) => {
  await signIn(page, MEMBER);
  await patch(page, (json) => voteOpenOn(json, "8", "7"));
  await toText(page);
  await note(page, "7").locator(".note-head").click();
  await expect(await noteRow(note(page, "7"), "Open proposal", "link")).toBeVisible();
  await expect(note(page, "7").getByRole("button", { name: "Withdraw proposal", exact: true })).toHaveCount(0);
});
