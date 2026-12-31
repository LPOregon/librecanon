// Report placement and corrected counts (SPEC §5): what a reader sees once the committee moves a recommendation within the report.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockRoster, mockWrites, patch, proposal, recordAction, signIn } from "./helpers";

type Vote = { placement: "primary" | "reserve" | "cut"; carried: boolean } & Record<string, unknown>;
/** #2 and #3 recommended 9 yes, 2 no, 1 abstain (trap 6a: the fixture has none); #2 also carries the given placement votes and corrections. */
/** #2 and #3 recommended; #2's decision id and revision are read at each snapshot read, so a test can replace them mid-test. */
const recommend = (page: Page, votes: Vote[] = [], corrections: unknown[] = [], decision2 = () => "902", revision2 = () => 1) =>
  patch(page, (json) => {
    for (const id of ["2", "3"]) {
      Object.assign(proposal(json, id), {
        status: "recommended",
        locked: true,
        statusHistory: [
          {
            id: id === "2" ? decision2() : `90${id}`,
            status: "recommended",
            date: "2026-03-03",
            by: "Chair",
            tally: { yes: 9, no: 2, abstain: 1 },
            ...(id === "2" && corrections.length && { corrections }),
          },
        ],
      });
    }
    proposal(json, "2").revision = revision2();
    proposal(json, "2").placementHistory = votes.map((v, i) => ({
      id: `v${i}`,
      decision: "902",
      question: "Move #2?",
      boundRev: 1,
      by: "Chair",
      date: "2026-03-04",
      tally: { yes: 7, no: 2, abstain: 0 },
      ...v,
    }));
  });
const row = (page: Page, id: string) => page.locator("li", { has: page.locator(`a.title[href="#/birthday-party/p/${id}"]`) });
const notice = async (page: Page) => {
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  return page.locator("#notice");
};

test("a carried cut takes the item out of the package, and its chip is quiet and says so", async ({ page }) => {
  await recommend(page, [{ placement: "cut", carried: true }]);
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party");
  const chip = row(page, "2").locator(".chip", { hasText: "Recommended" });
  await expect(chip).toContainText("removed from report");
  await expect(chip).not.toHaveClass(/is-gold/);
  await expect(page.getByText(/1 removed from report/)).toBeVisible();
  await page.getByRole("button", { name: "Select recommended" }).click();
  await expect(page.getByRole("region", { name: "Selection" })).toContainText("1 selected · #3");
  const n = await notice(page);
  await expect(n.getByRole("heading", { name: /^#3 / })).toBeVisible();
  await expect(n.getByRole("heading", { name: /^#2 / })).toHaveCount(0);
});

test("a failed cut leaves the item in the package, gold and without a suffix", async ({ page }) => {
  await recommend(page, [{ placement: "cut", carried: false }]);
  await page.goto("/#/birthday-party");
  const chip = row(page, "2").locator(".chip", { hasText: "Recommended" });
  await expect(chip).toHaveClass(/is-gold/);
  await expect(chip).not.toContainText("removed");
  await expect(chip).not.toContainText("if time permits");
  await expect((await notice(page)).getByRole("heading", { name: /^#2 / })).toBeVisible();
});

test("a carried reserve stays gold, says if time permits, and is in the Notice under that label", async ({ page }) => {
  await recommend(page, [{ placement: "reserve", carried: true }]);
  await page.goto("/#/birthday-party");
  const chip = row(page, "2").locator(".chip", { hasText: "Recommended" });
  await expect(chip).toHaveClass(/is-gold/);
  await expect(chip).toContainText("if time permits");
  const n = await notice(page);
  const item = n.locator("article", { has: page.getByRole("heading", { name: /^#2 / }) });
  await expect(item.getByText("If time permits", { exact: true })).toBeVisible();
  await page.getByRole("group", { name: "Document" }).getByText("Report", { exact: true }).click();
  await expect(page.locator("#report")).toContainText("Only if there is time · carried, 7 yes, 2 no, 0 abstain");
});

test("a corrected count shows in the chip, and the history keeps what was first recorded", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await recommend(
    page,
    [],
    [
      {
        id: "c1",
        tally: { yes: 8, no: 3, abstain: 1 },
        reason: "Miscopied",
        source: "Minutes p. 2",
        by: "Chair",
        date: "2026-03-05",
        recordedAt: "2026-03-05T10:00:00Z",
      },
    ],
  );
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator(".head .chip", { hasText: "Recommended" })).toContainText("8 yes, 3 no, 1 abstain · count corrected");
  await expect(page.getByText("9 yes, 2 no, 1 abstain")).toBeVisible();
  await expect(page.getByText(/Count corrected to 8 yes, 3 no, 1 abstain · Miscopied · source Minutes p\. 2/)).toBeVisible();
});

test("the placement history lists each vote, and one on a reconsidered decision says so", async ({ page }) => {
  await recommend(page, [
    { placement: "cut", carried: false },
    { placement: "reserve", carried: true, decision: "gone", question: "Earlier move", tally: undefined, consensus: true },
  ]);
  await page.goto("/#/birthday-party/p/2");
  const timeline = page.getByRole("list", { name: "Placement" });
  await expect(timeline.getByRole("listitem")).toHaveCount(2);
  await expect(timeline).toContainText("Move #2? · removed from the report · did not carry · 7 yes, 2 no, 0 abstain");
  await expect(timeline.getByRole("listitem").nth(1)).toContainText("Applied to a decision that was reopened");
});

test("a placement vote someone else recorded first keeps the chair's draft and says why", async ({ page }) => {
  await signIn(page);
  await recommend(page);
  const sent = await mockWrites(page, [{ path: /\/placement$/, status: 409, json: { error: "stale-placement" } }]);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Record a placement vote");
  const sheet = page.getByRole("dialog", { name: "Record a placement vote" });
  await sheet.getByLabel("Question as put").fill("Move #2 to the reserve list");
  await sheet.getByRole("group", { name: "If it carried, the item goes to" }).getByText("If time permits", { exact: true }).click();
  await sheet.getByRole("group", { name: "Result" }).getByText("Carried", { exact: true }).click();
  await sheet.getByRole("group", { name: "How it was decided" }).getByText("By consensus", { exact: true }).click();
  await sheet.getByRole("button", { name: "Record placement vote" }).click();
  await expect(page.getByText("Someone recorded a change first. Review the history, then try again.")).toBeVisible();
  expect(sent.find((r) => r.path.endsWith("/placement"))?.body).toMatchObject({
    placement: "reserve",
    carried: true,
    consensus: true,
    expected: 0,
    decision: 902,
    expectedRev: 1,
  });
  await recordAction(page, "Record a placement vote");
  await expect(sheet.getByLabel("Question as put")).toHaveValue("Move #2 to the reserve list");
  await expect(sheet.getByRole("group", { name: "Result" }).getByLabel("Carried")).toBeChecked();
});

test("a placement vote refused because the decision it was opened on was replaced reads the record again, keeps no draft, and binds the new decision", async ({
  page,
}) => {
  await signIn(page);
  const replaced = { now: false };
  await recommend(page, [], [], () => (replaced.now ? "912" : "902"));
  const sent = await mockWrites(page, [{ path: /\/placement$/, status: 409, json: { error: "stale-decision" }, times: 1 }]);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Record a placement vote");
  const sheet = page.getByRole("dialog", { name: "Record a placement vote" });
  await sheet.getByLabel("Question as put").fill("Remove #2 from the report");
  await sheet.getByRole("group", { name: "If it carried, the item goes to" }).getByText("Removed from the report", { exact: true }).click();
  await sheet.getByRole("group", { name: "Result" }).getByText("Carried", { exact: true }).click();
  replaced.now = true; // reconsidered and recommended again in another tab
  await sheet.getByRole("group", { name: "How it was decided" }).getByText("By consensus", { exact: true }).click();
  await sheet.getByRole("button", { name: "Record placement vote" }).click();
  await expect(page.getByText("The committee's decision changed since you started this.")).toBeVisible();
  expect(sent[0]!.body).toMatchObject({ decision: 902 });
  await recordAction(page, "Record a placement vote");
  await expect(sheet.getByLabel("Question as put")).toHaveValue("");
  await sheet.getByLabel("Question as put").fill("Keep #2 in the main report");
  await sheet.getByRole("group", { name: "If it carried, the item goes to" }).getByText("Main report", { exact: true }).click();
  await sheet.getByRole("group", { name: "Result" }).getByText("Did not carry", { exact: true }).click();
  await sheet.getByRole("group", { name: "How it was decided" }).getByText("By consensus", { exact: true }).click();
  await sheet.getByRole("button", { name: "Record placement vote" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.body).toMatchObject({ decision: 912, expected: 0 });
});

test("a placement vote refused because the proposal was brought onto a new text keeps its draft and binds the new revision", async ({
  page,
}) => {
  await signIn(page);
  const updated = { now: false };
  await recommend(
    page,
    [],
    [],
    () => "902",
    () => (updated.now ? 2 : 1),
  );
  const sent = await mockWrites(page, [{ path: /\/placement$/, status: 409, json: { error: "stale-revision" }, times: 1 }]);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Record a placement vote");
  const sheet = page.getByRole("dialog", { name: "Record a placement vote" });
  await sheet.getByLabel("Question as put").fill("Remove #2 from the report");
  await sheet.getByRole("group", { name: "If it carried, the item goes to" }).getByText("Removed from the report", { exact: true }).click();
  await sheet.getByRole("group", { name: "Result" }).getByText("Carried", { exact: true }).click();
  await sheet.getByRole("group", { name: "How it was decided" }).getByText("By consensus", { exact: true }).click();
  updated.now = true; // another chair pressed Update
  const reread = page.waitForResponse(/\/snapshot/);
  await sheet.getByRole("button", { name: "Record placement vote" }).click();
  await expect(page.getByText("Someone changed this since you opened it", { exact: false })).toBeVisible();
  await reread;
  expect(sent[0]!.body).toMatchObject({ decision: 902, expectedRev: 1 });
  await recordAction(page, "Record a placement vote");
  await expect(sheet.getByLabel("Question as put")).toHaveValue("Remove #2 from the report");
  await sheet.getByRole("button", { name: "Record placement vote" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.body).toMatchObject({ decision: 902, expectedRev: 2, placement: "cut" });
});

test("the page's gold button gives way while the placement or correction sheet is open", async ({ page }) => {
  await signIn(page);
  await recommend(page, [{ placement: "reserve", carried: true }]);
  await page.goto("/#/birthday-party/p/2");
  const pageGold = page.locator(".btn.is-primary:visible:not(dialog *)");
  // The chair's page is quiet at rest; a comment being written has the gold button.
  await page.getByLabel("Add a comment").fill("A thought.");
  await expect(pageGold).toHaveCount(1);
  await recordAction(page, "Record a placement vote");
  const placement = page.getByRole("dialog", { name: "Record a placement vote" });
  await expect(placement).toBeVisible();
  await expect(pageGold).toHaveCount(0);
  await placement.getByRole("button", { name: "Cancel" }).click();
  await expect(pageGold).toHaveCount(1);
  await page.getByRole("button", { name: /^Correct the count: / }).click();
  await expect(page.getByRole("dialog", { name: "Correct the count" })).toBeVisible();
  await expect(pageGold).toHaveCount(0);
});

test("Correct the count starts from the count as recorded", async ({ page }) => {
  await signIn(page);
  await recommend(page, [{ placement: "reserve", carried: true }]);
  await page.goto("/#/birthday-party/p/2");
  await page.getByRole("button", { name: /^Correct the count: / }).click();
  const sheet = page.getByRole("dialog", { name: "Correct the count" });
  await expect(sheet.getByLabel(/^Yes\b/)).toHaveValue("7");
  await expect(sheet.getByLabel(/^No\b/)).toHaveValue("2");
  await expect(sheet.getByRole("button", { name: "Correct the count" })).toBeDisabled(); // reason and source are required
});

const CROSSED =
  "This count gives the opposite result to the one recorded. Correcting the count leaves the placement as it is. If the placement is wrong, record a new placement vote.";
const openCorrect = async (page: Page) => {
  await page.getByRole("button", { name: /^Correct the count: / }).click();
  return page.getByRole("dialog", { name: "Correct the count" });
};
const explain = async (sheet: Locator) => {
  await sheet.getByLabel("Reason").fill("Miscopied.");
  await sheet.getByLabel("Source").fill("The minutes.");
};

test("a placement count corrected onto the other side is sent only by its second button", async ({ page }) => {
  await signIn(page);
  await recommend(page, [{ placement: "reserve", carried: true }]);
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/p/2");
  await page.getByRole("button", { name: /^Correct the count: / }).click();
  const sheet = page.getByRole("dialog", { name: "Correct the count" });
  await sheet.getByLabel(/^Yes\b/).fill("2");
  await sheet.getByLabel(/^No\b/).fill("7");
  await sheet.getByLabel("Reason").fill("Miscopied.");
  await sheet.getByLabel("Source").fill("The minutes.");
  await sheet.getByRole("button", { name: "Correct the count", exact: true }).click();
  const warning = sheet.getByRole("alert");
  await expect(warning).toHaveText(CROSSED);
  await expect(warning).toBeFocused();
  expect(sent).toEqual([]);
  // Another count asks afresh.
  await sheet.getByLabel(/^Yes\b/).fill("3");
  await expect(warning).toHaveCount(0);
  await sheet.getByRole("button", { name: "Correct the count", exact: true }).click();
  const anyway = sheet.getByRole("button", { name: "Correct the count anyway" });
  // The second click of a double-click lands on the button that was not there for the first.
  await anyway.dispatchEvent("click", { detail: 2 });
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);
  await anyway.click();
  await expect(page.getByText("Count on #2 corrected. The placement is unchanged.")).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(["/api/proposal/5/correction"]); // #2's own number
});

test("a roll call corrected onto the other side warns as a count does", async ({ page }) => {
  await signIn(page);
  const roll = [
    { member: "Ann", vote: "yes" },
    { member: "Bo", vote: "yes" },
    { member: "Cy", vote: "no" },
  ];
  await recommend(page, [{ placement: "reserve", carried: true, tally: undefined, roll }]);
  await mockRoster(
    page,
    roll.map((r, i) => ({ id: i + 1, name: r.member, role: "member" })),
  );
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/p/2");
  const sheet = await openCorrect(page);
  await sheet.getByLabel("Ann").selectOption("no");
  await explain(sheet);
  await sheet.getByRole("button", { name: "Correct the count", exact: true }).click();
  await expect(sheet.getByRole("alert")).toHaveText(CROSSED);
  expect(sent).toEqual([]);
  await sheet.getByRole("button", { name: "Correct the count anyway" }).click();
  await expect.poll(() => sent.length).toBe(1);
});

test("after another correction came first, the next try is measured from the count that now stands", async ({ page }) => {
  await signIn(page);
  const vote: Vote = { placement: "reserve", carried: true };
  await recommend(page, [vote]);
  const sent: unknown[] = [];
  await page.route("**/api/proposal/5/correction", (route) => {
    sent.push(route.request().postDataJSON());
    // Someone else's correction, onto the other side, is on the record by the time this one is refused.
    vote["corrections"] = [
      { id: "77", tally: { yes: 2, no: 7, abstain: 0 }, reason: "Recount.", source: "Ballots.", by: "Chair", date: "2026-03-05" },
    ];
    return route.fulfill({ status: 409, json: { error: "stale-correction" } });
  });
  await page.goto("/#/birthday-party/p/2");
  const sheet = await openCorrect(page);
  await sheet.getByLabel(/^Yes\b/).fill("8");
  await explain(sheet);
  await sheet.getByRole("button", { name: "Correct the count", exact: true }).click();
  await expect(page.getByText("Someone recorded a change first.")).toBeVisible();
  // The page has read the other correction.
  await expect(page.getByText("corrected", { exact: false }).first()).toBeVisible();
  await openCorrect(page);
  await sheet.getByRole("button", { name: "Correct the count", exact: true }).click();
  await expect(sheet.getByRole("alert")).toHaveText(CROSSED);
  expect(sent).toHaveLength(1);
});

test("a decision's count is corrected in the step, not from the history", async ({ page }) => {
  await signIn(page);
  await recommend(page);
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator('.zone [data-step="2"]').getByRole("button", { name: "Correct the record", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Correct the count/ })).toHaveCount(0);
});

test("a roster that cannot be read says so on every open, and clears when it can", async ({ page }) => {
  await signIn(page);
  await recommend(page);
  let up = false;
  await page.route(/\/api\/members\?/, (route) =>
    route.fulfill(
      up
        ? { json: { people: [{ id: 1, name: "Wren Ashby", role: "member", admin: false }] } }
        : { status: 500, json: { error: "unavailable" } },
    ),
  );
  await page.goto("/#/birthday-party/p/2");
  const sheet = page.getByRole("dialog", { name: "Record a placement vote" });
  // An all-absent roll has its own alert; this is the roster's.
  const failed = sheet.getByRole("alert").filter({ hasNotText: "No votes are counted" });
  for (let open = 0; open < 2; open++) {
    await recordAction(page, "Record a placement vote");
    await sheet.getByText("Roll call", { exact: true }).click();
    await expect(failed).toBeVisible();
    await sheet.getByRole("button", { name: "Cancel" }).click();
  }
  up = true;
  await recordAction(page, "Record a placement vote");
  await sheet.getByText("Roll call", { exact: true }).click();
  await expect(sheet.getByText("Wren Ashby")).toBeVisible();
  await expect(failed).toHaveCount(0);
});
