// Minority reports on the Proposal page (SPEC §5; RONR 51:64-71).
import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, signIn, railAction, recordAction } from "./helpers";

const aside = (page: Page) => page.getByRole("complementary", { name: "Actions and history" });
const signers = (page: Page) => aside(page).getByRole("region", { name: "Signers" });

/** #1 decided (with a roll call), and #2 optionally declared its minority report with these signers. */
const fixture = (
  page: Page,
  mr?: { signers: Array<{ name: string; note?: string }>; declaredBy?: string },
  extra: (json: any) => void = () => {},
) =>
  patch(page, (json) => {
    const d = proposal(json, "1");
    d.locked = true;
    d.status = "recommended";
    d.statusHistory = [
      {
        id: "1",
        status: "recommended",
        roll: [
          { member: "Yan Yes", vote: "yes" },
          { member: "Nora No", vote: "no" },
          { member: "Abe Absent", vote: "absent" },
        ],
      },
    ];
    if (mr) proposal(json, "2").minorityReport = { for: "1", declaredAt: "2026-11-20T00:00:00Z", ...mr };
    extra(json);
  });

test("a member declares a proposal the minority report for a decided one, with a note", async ({ page }) => {
  await fixture(page, undefined, (json) => {
    proposal(json, "2").author = "Alex Writer";
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Declare as minority report");
  const sheet = page.getByRole("dialog");
  // Anyone may declare anyone's proposal (SPEC §5), so the sheet says whose this is.
  await expect(sheet.getByText("Alex Writer wrote #2.")).toBeVisible();
  await expect(sheet.getByText("The list holds decided proposals that are open and are not minority reports themselves.")).toBeVisible();
  // #1 is not a rival of #2, so nothing is picked for the member.
  await expect(sheet.getByRole("button", { name: /^Decision answered/ })).toHaveText(/Choose a decision/);
  await expect(sheet.getByRole("button", { name: "Declare", exact: true })).toBeDisabled();
  await sheet.getByRole("button", { name: /^Decision answered/ }).click();
  const picker = page.getByRole("dialog", { name: "Decision answered" });
  await expect(picker.getByRole("button", { name: /^#\d+/ })).toHaveText([/^#1 /]);
  await picker.getByRole("button", { name: /^#1 / }).click();
  await sheet.getByRole("textbox", { name: /Any part of this report you do not agree with/ }).fill("Except the proviso");
  await sheet.getByRole("button", { name: "Declare" }).click();
  await expect
    .poll(() => sent.map((s) => [s.path, s.body]))
    .toContainEqual([
      "/api/proposal/5/minority-report",
      { set: "birthday-party", action: "declare", for: "1", rev: expect.any(Number), note: "Except the proviso" },
    ]);
});

test("with names hidden the declare sheet does not say who wrote the proposal", async ({ page }) => {
  await fixture(page, undefined, (json) => {
    json.visibility = "redacted";
    proposal(json, "2").author = "Committee member";
  });
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Declare as minority report");
  const sheet = page.getByRole("dialog", { name: "Declare #2 a minority report" });
  await expect(sheet.getByRole("button", { name: /^Decision answered/ })).toBeVisible();
  await expect(sheet.getByText(/wrote #2/)).toHaveCount(0);
});

test("the decision picker starts on the proposal this one is an alternative to, not the lowest number", async ({ page }) => {
  await fixture(page, undefined, (json) => {
    const other = proposal(json, "3");
    other.locked = true;
    other.status = "recommended";
    other.statusHistory = [{ id: "3", status: "recommended" }];
    proposal(json, "2").alternatives = ["3"];
  });
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Declare as minority report");
  const sheet = page.getByRole("dialog", { name: "Declare #2 a minority report" });
  await expect(sheet.getByRole("button", { name: /^Decision answered/ })).toContainText("#3");
});

test("find a minority report's decision by number or title among similar proposals", async ({ page }) => {
  await fixture(page, undefined, (json) => {
    const template = proposal(json, "1");
    for (let number = 100; number < 145; number++) {
      birthdayParty(json).proposals.push({
        ...template,
        id: `${number}`,
        number,
        title: "Review the standing rules",
        author: number === 144 ? "Taylor Member" : "Alex Member",
      });
    }
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await (await railAction(page, "Declare as minority report")).press("Enter");
  const sheet = page.getByRole("dialog", { name: "Declare #2 a minority report" });
  const note = sheet.getByRole("textbox", { name: /Any part of this report you do not agree with/ });
  await note.fill("Keep this draft note.");
  const trigger = sheet.getByRole("button", { name: /^Decision answered/ });
  await trigger.press("Enter");
  const picker = page.getByRole("dialog", { name: "Decision answered" });
  const search = picker.getByRole("searchbox", { name: "Find a proposal" });
  await search.fill("review standing rules");
  await expect(picker.getByRole("button", { name: /^#\d+ Review the standing rules/ })).toHaveCount(45);
  await search.fill("#144");
  const result = picker.getByRole("button", { name: /#144 Review the standing rules.*Taylor Member/ });
  await search.press("ArrowDown");
  await expect(result).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("#144");
  await expect(note).toHaveValue("Keep this draft note.");
  await sheet.getByRole("button", { name: "Declare", exact: true }).press("Enter");
  await expect
    .poll(() => sent.map((s) => s.body))
    .toContainEqual({ set: "birthday-party", action: "declare", for: "144", rev: expect.any(Number), note: "Keep this draft note." });
});

test("a declared report shows its signers with reservations, how many more it needs, and Add my name as the member's primary action", async ({
  page,
}) => {
  await fixture(
    page,
    { signers: [{ name: "Dee Declarer", note: "Except section 2" }], declaredBy: "Dee Declarer" },
    (json) => (json.minorityReport = { allowed: true, minSigners: 3 }),
  );
  const sent = await mockWrites(page);
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator(".head").getByText("Minority report on #1")).toBeVisible();
  await expect(signers(page)).toContainText("Dee Declarer");
  await expect(signers(page)).toContainText("Dee Declarer · Reservation: Except section 2");
  await expect(signers(page)).toContainText("Needs 2 more signers");
  const sign = aside(page).getByRole("button", { name: "Add my name", exact: true });
  await expect(sign).toHaveClass(/is-primary/);
  await sign.click();
  await page
    .getByRole("dialog")
    .getByRole("textbox", { name: /Any part of this report you do not agree with/ })
    .fill("The date");
  await page.getByRole("dialog").getByRole("button", { name: "Add my name" }).click();
  await expect
    .poll(() => sent.map((s) => s.body))
    .toContainEqual({
      set: "birthday-party",
      action: "sign",
      for: expect.any(String),
      rev: expect.any(Number),
      note: "The date",
      was: null,
    });
});

test("a signer sees Take my name off and Change my reservation, not Add my name, and can change the reservation", async ({ page }) => {
  await fixture(page, { signers: [{ name: "Dee Declarer" }, { name: "Pat Member", note: "Old" }], declaredBy: "Dee Declarer" });
  const sent = await mockWrites(page, [
    { path: "/api/proposal/5/minority-report", status: 429, json: { error: "rate-limited" }, times: 1 },
  ]);
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await expect(signers(page)).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Add my name", exact: true, includeHidden: true })).toHaveCount(0);
  await expect(aside(page).getByRole("button", { name: "Withdraw the declaration", exact: true, includeHidden: true })).toHaveCount(0);
  await recordAction(page, "Change my reservation");
  const note = page.getByRole("dialog").getByRole("textbox", { name: /Any part of this report you do not agree with/ });
  await expect(note).toHaveValue("Old");
  await note.fill("New");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(1);
  await recordAction(page, "Change my reservation"); // refused: the words typed are still there
  await expect(note).toHaveValue("New");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.length).toBe(2);
  await expect
    .poll(() => sent.map((s) => s.body))
    .toContainEqual({ set: "birthday-party", action: "sign", for: expect.any(String), rev: expect.any(Number), note: "New", was: "Old" });
  await recordAction(page, "Take my name off");
  await expect.poll(() => sent.map((s) => s.body)).toContainEqual({ set: "birthday-party", action: "unsign" });
});

test("an author who declared their own proposal is not offered to withdraw the declaration once someone else signed", async ({ page }) => {
  await fixture(page, { declaredBy: "Pat Member", signers: [{ name: "Pat Member" }, { name: "Sam Signer" }] }, (json) => {
    proposal(json, "2").author = "Pat Member";
    birthdayParty(json).config.minority_report = { allowed: false };
  });
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  // Their own name still comes off.
  await expect(await railAction(page, "Take my name off")).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Withdraw the declaration", exact: true, includeHidden: true })).toHaveCount(0);
});

test("the declarer withdraws the declaration while the only signer; the chair has no control over another's report", async ({ page }) => {
  await fixture(page, { signers: [{ name: "Dee Declarer" }], declaredBy: "Dee Declarer" });
  const sent = await mockWrites(page);
  await signIn(page, { name: "Chris Chair", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/p/2");
  await expect(signers(page)).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Withdraw the declaration", exact: true, includeHidden: true })).toHaveCount(0);
  await expect(aside(page).getByRole("button", { name: /Remove/ })).toHaveCount(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await fixture(page, { signers: [{ name: "Dee Declarer" }], declaredBy: "Dee Declarer" });
  const again = await mockWrites(page);
  await signIn(page, { name: "Dee Declarer", roles: { "birthday-party": "member" } });
  await page.reload();
  await recordAction(page, "Withdraw the declaration");
  await expect.poll(() => again.map((s) => s.body)).toContainEqual({ set: "birthday-party", action: "undeclare" });
  expect(sent).toHaveLength(0);
});

test("the proposal it answers says a minority report has been filed, and the list row says what it answers", async ({ page }) => {
  await fixture(page, { signers: [{ name: "Dee Declarer" }] });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.locator(".head")).toContainText("A minority report has been filed: #2");
  await page.goto("/#/birthday-party");
  await expect(page.getByText("Minority report on #1")).toBeVisible();
});

test("a reconsidered decision shows the note, and signing stays open", async ({ page }) => {
  await fixture(page, { signers: [{ name: "Dee Declarer" }] }, (json) => {
    const d = proposal(json, "1");
    d.status = "discussing";
    d.statusHistory.push({ id: "2", status: "discussing", reconsiders: "1" });
  });
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await expect(signers(page)).toContainText("The decision it answered was reopened");
  await expect(aside(page).getByRole("button", { name: "Add my name", exact: true })).toBeVisible();
});

test("where minority reports are barred, the note and no controls", async ({ page }) => {
  await fixture(
    page,
    { signers: [{ name: "Dee Declarer" }] },
    (json) => (birthdayParty(json).config.minority_report = { allowed: false, basis: "Bylaws Art. 9" }),
  );
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator(".head")).toContainText("Minority reports are not permitted (Bylaws Art. 9)");
  await expect(signers(page)).toHaveCount(0);
  for (const name of ["Add my name", "Declare as minority report", "Take my name off"])
    await expect(aside(page).getByRole("button", { name, exact: true, includeHidden: true })).toHaveCount(0);
});

test("a signer recorded yes or absent on the roll is flagged, one recorded no is not", async ({ page }) => {
  await fixture(page, { signers: [{ name: "Yan Yes" }, { name: "Nora No" }, { name: "Abe Absent" }] });
  await page.goto("/#/birthday-party/p/2");
  const items = signers(page).locator("li");
  await expect(items.nth(0)).toContainText("Recorded as yes on #1");
  await expect(items.nth(1)).not.toContainText("Recorded as");
  await expect(items.nth(2)).toContainText("Recorded as absent on #1");
});

test("a redacted instance shows Committee member signers, their reservations, and no flag", async ({ page }) => {
  await fixture(page, { signers: [{ name: "Committee member", note: "Except 3" }], declaredBy: "Committee member" }, (json) => {
    json.visibility = "redacted";
    delete proposal(json, "1").statusHistory[0].roll;
  });
  await page.goto("/#/birthday-party/p/2");
  await expect(signers(page)).toContainText("Committee member");
  await expect(signers(page)).toContainText("Committee member · Reservation: Except 3");
  await expect(signers(page)).not.toContainText("Recorded as");
});

test("where minority reports are barred, the declarer can still take their name off and withdraw the declaration", async ({ page }) => {
  await fixture(
    page,
    { signers: [{ name: "Dee Declarer" }], declaredBy: "Dee Declarer" },
    (json) => (birthdayParty(json).config.minority_report = { allowed: false }),
  );
  const sent = await mockWrites(page);
  await signIn(page, { name: "Dee Declarer", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await expect(await railAction(page, "Take my name off")).toBeVisible();
  await expect(signers(page)).toHaveCount(0);
  await expect(aside(page).getByRole("button", { name: "Add my name", exact: true, includeHidden: true })).toHaveCount(0);
  await recordAction(page, "Withdraw the declaration");
  await expect.poll(() => sent.map((s) => s.body)).toContainEqual({ set: "birthday-party", action: "undeclare" });
});

test("on a redacted instance, signing warns that it replaces any earlier note, and an imported declaration offers no withdrawal", async ({
  page,
}) => {
  await fixture(page, { signers: [{ name: "Committee member", note: "Except 3" }] }, (json) => {
    json.visibility = "redacted";
    delete proposal(json, "1").statusHistory[0].roll;
  });
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await expect(signers(page)).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Withdraw the declaration", exact: true, includeHidden: true })).toHaveCount(0); // no declarer: an import
  await recordAction(page, "Add my name");
  await expect(page.getByRole("dialog")).toContainText("signing again replaces your reservation");
});

test("a declared minority report offers no amendment", async ({ page }) => {
  await signIn(page, { name: "Nora No", roles: { "birthday-party": "member" } });
  await fixture(page);
  await page.goto("/#/birthday-party/p/2");
  await expect(aside(page).getByRole("button", { name: "Amend", exact: true })).toBeVisible();
  await fixture(page, { signers: [{ name: "Nora No" }] });
  await page.reload();
  await expect(page.getByText(/^Minority report on/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
});

test("a proposal the committee cut can be declared a minority report on its own decision, and the page and Reports say so", async ({
  page,
}) => {
  let declared = false;
  await fixture(page, undefined, (json) => {
    const cut = proposal(json, "2");
    cut.locked = true;
    cut.status = "not-recommended";
    cut.statusHistory = [{ id: "2", status: "not-recommended" }];
    if (declared) cut.minorityReport = { for: "2", declaredAt: "2026-11-20T00:00:00Z", signers: [{ name: "Pat Member" }] };
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Declare as minority report");
  const sheet = page.getByRole("dialog", { name: "Declare #2 a minority report" });
  await expect(sheet.getByRole("button", { name: /^Decision answered/ })).toContainText("The committee's decision on this proposal");
  await sheet.getByRole("button", { name: "Declare", exact: true }).click();
  await expect
    .poll(() => sent.map((s) => s.body))
    .toContainEqual({ set: "birthday-party", action: "declare", for: "2", rev: expect.any(Number) });
  declared = true;
  await page.reload();
  const says = "Minority report: the signers ask that this proposal be adopted.";
  await expect(page.locator(".head").getByText(says)).toBeVisible();
  await expect(page.getByText(/minority reports? (has|have) been filed/i)).toHaveCount(0);
  await expect(page.getByText("The decision this minority report answers")).toHaveCount(0);
  await page.goto("/#/birthday-party/reports");
  const section = page.getByRole("region", { name: "Minority reports" });
  await expect(section.getByRole("region", { name: "Minority report #2" })).toHaveCount(1);
  await expect(section).toContainText(says);
  await expect(section).toContainText("ask that #2 be adopted.");
  await expect(page.getByRole("region", { name: "Not recommended" }).getByRole("link", { name: /^#2 — / })).toBeVisible();
  await page.goto("/#/birthday-party");
  await expect(page.getByText("Minority report asking for adoption")).toBeVisible();
});

test("the chair is told why a declared report is offered no recommendation, on reopening its decision and after", async ({ page }) => {
  let reopened = false;
  await fixture(page, undefined, (json) => {
    const cut = proposal(json, "2");
    const history = [{ id: "2", status: "not-recommended" }];
    cut.locked = true; // decided, then reopened with the vote open again
    cut.status = reopened ? "discussing" : "not-recommended";
    cut.statusHistory = reopened ? [...history, { id: "3", status: "discussing", reconsiders: "2" }] : history;
    cut.minorityReport = { for: "2", declaredAt: "2026-11-20T00:00:00Z", signers: [{ name: "Pat Member" }] };
  });
  await signIn(page, { name: "Chair", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/p/2");
  const why =
    "A minority report cannot be recommended. Its author can withdraw the report; so can the member who declared it, while no one else has signed. Or file the wording as a new proposal.";
  const chair = aside(page).getByRole("region", { name: "Stage and decision" });
  await chair.getByRole("button", { name: "Reopen", exact: true }).click();
  await expect(chair.getByText(why)).toBeVisible();
  reopened = true;
  await page.reload();
  await expect(chair.getByText(why)).toBeVisible();
  await expect(chair.getByRole("button", { name: "Recommended", exact: true })).toHaveCount(0);
});

test("a member writes a report that asks for no change, from the page and from Reports", async ({ page }) => {
  await fixture(page);
  const sent = await mockWrites(page);
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/1");
  await recordAction(page, "Write a minority report");
  const sheet = page.getByRole("dialog", { name: "Write a minority report" });
  await expect(sheet.getByLabel("Title")).toHaveValue("Minority report on #1");
  for (const box of await sheet.locator("textarea").all()) await box.fill("The present text works.");
  await sheet.getByRole("button", { name: "File the report" }).click();
  await expect
    .poll(() => sent.map((s) => [s.path, s.body]))
    .toContainEqual(["/api/propose", expect.objectContaining({ minorityFor: "1", changes: [], filingKey: expect.any(String) })]);
  await expect(sheet).toBeHidden();
  await expect(page).not.toHaveURL(/\/p\/1$/); // the app opens the filed report by itself: leaving before that would be undone
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Write a minority report" }).click();
  await expect(sheet.getByRole("button", { name: /^Decision answered/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: "File the report" })).toBeDisabled();
});

test("a member adds their name to a report", async ({ page }) => {
  await fixture(page, { signers: [{ name: "Ada Signer" }] });
  const sent = await mockWrites(page);
  await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Add my name");
  const sheet = page.getByRole("dialog", { name: "Add your name to the minority report on #1" });
  await sheet.getByRole("button", { name: "Add my name" }).click();
  await expect.poll(() => sent.map((s) => s.body)).toContainEqual(expect.objectContaining({ action: "sign", for: "1" }));
});

test.describe("the words of a report being written", () => {
  const WORDS = "The present text works.";
  const write = async (page: Page, answers: Parameters<typeof mockWrites>[1] = []) => {
    await fixture(page);
    const sent = await mockWrites(page, answers);
    await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
    await page.goto("/#/birthday-party/p/1");
    await recordAction(page, "Write a minority report");
    const sheet = page.getByRole("dialog", { name: "Write a minority report" });
    for (const box of await sheet.locator("textarea").all()) await box.fill(WORDS);
    return { sent, sheet, first: sheet.locator("textarea").first() };
  };
  const focusWindow = async (page: Page) => {
    const answered = page.waitForResponse("**/api/session");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await answered;
  };

  test("stay as sent after a lost answer and a refusal, and go again under the same key", async ({ page }) => {
    const { sent, sheet, first } = await write(page, [
      { path: "/api/propose", status: 500, json: {}, times: 1 },
      { path: "/api/propose", status: 403, json: { error: "forbidden" }, times: 1 },
    ]);
    const send = sheet.getByRole("button", { name: "File the report" });
    await send.click();
    await expect(sheet.getByText("The result could not be confirmed.", { exact: false })).toBeVisible();
    await sheet.getByRole("button", { name: "Check the record" }).click();
    await send.click();
    await expect.poll(() => sent.length).toBe(2);
    await expect(send).toBeEnabled();
    await expect(first).not.toBeEditable();
    await send.click();
    await expect(sheet).toHaveCount(0);
    expect(sent).toHaveLength(3);
    expect(sent[2]!.body).toEqual(sent[0]!.body);
  });

  test("stay when a session check fails, and go when another person is signed in", async ({ page }) => {
    const { sheet, first } = await write(page);
    await page.route("**/api/session", (route) => route.fulfill({ status: 500, json: {} }), { times: 1 });
    await focusWindow(page);
    await expect(first).toHaveValue(WORDS);
    await focusWindow(page);
    await expect(first).toHaveValue(WORDS);
    await signIn(page, { name: "Lee Member", roles: { "birthday-party": "member" }, email: "lee@example.org" });
    await focusWindow(page);
    await expect(sheet).toHaveCount(0);
    await recordAction(page, "Write a minority report");
    await expect(first).toHaveValue("");
  });

  test("stay when the session ended, and cannot be filed until the same person is back", async ({ page }) => {
    const { sent, sheet, first } = await write(page, [{ path: "/api/propose", status: 401, json: { error: "signed-out" }, times: 1 }]);
    const send = sheet.getByRole("button", { name: "File the report" });
    await send.click();
    await expect(sheet.getByText("Your session ended.", { exact: false })).toBeVisible();
    await expect(send).toBeDisabled();
    await expect(first).toHaveValue(WORDS);
    await focusWindow(page);
    await expect(send).toBeEnabled();
    await send.click();
    await expect(sheet).toHaveCount(0);
    expect(sent).toHaveLength(2);
  });
});

test.describe("a report that asks for the proposal itself", () => {
  /** #2 was cut; `now.open` puts it back before the committee, on a newer record, as the Worker would serve it. */
  const cut = async (page: Page) => {
    const now = { open: false };
    await page.route("**/api/snapshot", async (route) => {
      const res = await route.fetch({ url: new URL("/data/snapshot.json", route.request().url()).href });
      const json = await res.json();
      const p = proposal(json, "2");
      if (now.open) json.revision += 1;
      else Object.assign(p, { locked: true, status: "not-recommended", statusHistory: [{ id: "2", status: "not-recommended" }] });
      await route.fulfill({ json, headers: { etag: `"${json.revision}"` } });
    });
    const sent = await mockWrites(page);
    await signIn(page, { name: "Pat Member", roles: { "birthday-party": "member" } });
    await page.goto("/#/birthday-party/p/2");
    await recordAction(page, "Write a minority report");
    const form = page.getByRole("dialog", { name: "Write a minority report" });
    await form.getByRole("radio", { name: "Adopt #2" }).check();
    await form.getByRole("button", { name: "Continue" }).click();
    const declare = page.getByRole("dialog", { name: "Declare #2 a minority report" });
    await expect(declare).toBeVisible();
    return { now, sent, form, declare };
  };

  test("declares it on its own decision", async ({ page }) => {
    const { sent, declare } = await cut(page);
    await declare.getByRole("button", { name: "Declare", exact: true }).click();
    await expect(declare).toHaveCount(0);
    expect(sent.map((s) => [s.path, s.body])).toEqual([
      ["/api/proposal/5/minority-report", expect.objectContaining({ action: "declare", for: "2" })],
    ]);
  });

  test("comes back to the form, with the reason, when its decision is reopened meanwhile", async ({ page }) => {
    const { now, form, declare } = await cut(page);
    now.open = true;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(declare).toHaveCount(0);
    await expect(form.getByText("#2 no longer has a decision to answer.")).toBeVisible();
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(form).toHaveCount(0);
  });
});
