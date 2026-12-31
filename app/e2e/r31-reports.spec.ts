import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, patch, proposal, signIn } from "./helpers";

// Fix round 2026-12-31, reports lane: publishing after a refusal, the report explanation box, later editions and the phone's views.

/** #2 recommended with nothing missing: the smallest package that can be published. */
const recommend = (json: any) => {
  const p = proposal(json, "2");
  Object.assign(p, {
    status: "recommended",
    locked: true,
    statusHistory: [
      {
        id: "1",
        status: "recommended",
        date: "2026-03-03",
        boundRev: p.revision,
        wording: { boundRev: p.revision, baseShas: {}, blanks: p.blanks, edits: "current" },
      },
    ],
  });
  birthdayParty(json).config.template = [];
};

const openPublish = async (page: Page) => {
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("button", { name: "Publish edition…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish edition" });
  const confirm = dialog.getByRole("button", { name: "Confirm publication" });
  await expect(confirm).toBeEnabled();
  return { dialog, confirm };
};
const refusedOnce = { path: "/api/editions", status: 409, json: { error: "stale-preview" }, times: 1 };

test("a refusal that changed nothing in the edition publishes with the one press", async ({ page }) => {
  let moved = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (moved) json.revision += 1;
  });
  const writes = await mockWrites(page, [refusedOnce]);
  const { confirm } = await openPublish(page);
  moved = true;
  await confirm.click();
  await expect(page).toHaveURL(/reports\/2027-draft-1$/);
  expect(writes).toHaveLength(2);
  expect(writes[1]!.body).toEqual({ ...writes[0]!.body, expectedRevision: writes[0]!.body.expectedRevision + 1 });
});

test("a record that keeps moving is sent twice at most, and the notice takes the focus", async ({ page }) => {
  let moved = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (moved) json.revision += 1;
  });
  const writes = await mockWrites(page, [{ ...refusedOnce, times: 2 }]);
  const { dialog, confirm } = await openPublish(page);
  moved = true;
  await confirm.click();
  const notice = dialog.getByRole("alert");
  await expect(notice).toHaveText("The record changed, but this edition is as you reviewed it. Press Confirm publication again.");
  await expect(notice).toBeFocused();
  await expect(notice).toBeInViewport();
  expect(writes).toHaveLength(2);
});

test("an edition that changed under the dialog is not sent again, and the notice comes into view", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 500 });
  let moved = false;
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    if (!moved) return;
    json.revision += 1;
    proposal(json, "2").title = "Circulate minutes within one week";
  });
  const writes = await mockWrites(page, [refusedOnce]);
  const { dialog, confirm } = await openPublish(page);
  moved = true;
  await confirm.click();
  const notice = dialog.getByRole("alert");
  await expect(notice).toHaveText("The record changed while you were reviewing it.");
  await expect(notice).toBeFocused();
  await expect(notice).toBeInViewport();
  await expect(confirm).toBeDisabled();
  expect(writes).toHaveLength(1);
});

const REASON = "Members cannot correct minutes they first see at the next meeting.";
/** The committee read of #2's report explanations, in the shape `loadRationales` takes. */
const committeeRead = (rationales: unknown[] = []) => ({
  dataVersion: 1,
  decision: "1",
  revision: 1,
  headings: ["Justification"],
  current: { Justification: "0" },
  canSubmit: true,
  canAccept: true,
  rationales,
});
const waitingText = (submittedBy: string) => ({
  id: "7",
  heading: "Justification",
  text: "A newer reason.",
  decision: "1",
  revision: 1,
  submittedBy,
  submittedAt: "2026-03-04T00:00:00Z",
  state: "pending",
});
const explained = (json: any) => {
  recommend(json);
  birthdayParty(json).config.template = [{ heading: "Justification", role: "rationale", required: true }];
};
const openExplanation = async (page: Page, rationales: unknown[] = []) => {
  await page.route("**/api/report-rationales?*", (route) => route.fulfill({ json: committeeRead(rationales) }));
  await page.goto("/#/birthday-party/p/2");
  const section = page.getByRole("region", { name: "Report explanation" });
  return {
    section,
    box: section.getByLabel("Report text for Justification (replaces the text above in the Report)"),
    add: section.getByRole("button", { name: "Add to the list (Justification)" }),
  };
};

test("the report explanation box opens holding what the Report prints, and sends only a change to it", async ({ page }) => {
  await signIn(page);
  await patch(page, explained);
  const writes = await mockWrites(page);
  const { box, add } = await openExplanation(page);
  await expect(box).toHaveValue(REASON);
  await expect(add).toBeDisabled();
  await box.fill(`${REASON}\n\nThe secretary agrees.`);
  await add.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]!.body.text).toBe(`${REASON}\n\nThe secretary agrees.`);
  await expect(box).toHaveValue(REASON);
  await expect(add).toBeDisabled();
});

test("the box opens on one's own waiting text, which sending would replace", async ({ page }) => {
  await signIn(page);
  await patch(page, explained);
  const { box, add } = await openExplanation(page, [waitingText("E2E Member")]);
  await expect(box).toHaveValue("A newer reason.");
  await expect(add).toBeDisabled();
  await box.fill(REASON);
  await expect(add).toBeDisabled();
  await box.fill("A newer reason, said better.");
  await expect(add).toBeEnabled();
});

test("a text accepted while someone is typing is said, and their words are kept", async ({ page }) => {
  let moved = false;
  await signIn(page);
  // Served as the Worker's record, which an open page re-reads on focus.
  await page.route("**/api/snapshot", async (route) => {
    const json = await (await page.request.get("/data/snapshot.json")).json();
    explained(json);
    if (moved) {
      json.revision += 1;
      proposal(json, "2").rationales = [
        {
          id: "3",
          heading: "Justification",
          text: "Accepted meanwhile.",
          decision: "1",
          revision: proposal(json, "2").revision,
          acceptedBy: "Chair",
          acceptedAt: "2026-03-05T00:00:00Z",
        },
      ];
    }
    await route.fulfill({ json });
  });
  const { section, box } = await openExplanation(page);
  const changed = section.getByText("The text above changed while you were typing.");
  await box.fill("My note.");
  await expect(changed).toHaveCount(0);
  moved = true;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(changed).toBeVisible();
  await expect(box).toHaveValue("My note.");
});

const listed = (slug: string, name: string, date: string) => ({ slug, name, designation: "draft", date, publishedBy: "Chair" });
const DRAFT_1 = listed(
  "2027-draft-1",
  "What the committee agrees on so far, for the meeting in January, with every change still open. Nothing is adopted.",
  "2026-11-20",
);
const DRAFT_2 = listed("2027-draft-2", DRAFT_1.name, "2026-11-24");

test("an older edition says a later one exists, and its running head is one line", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).editions = [DRAFT_2, DRAFT_1];
  });
  await page.route("**/api/editions/birthday-party/*", (route) => {
    const e = route.request().url().includes("draft-1") ? DRAFT_1 : DRAFT_2;
    return route.fulfill({
      json: {
        ...e,
        v: 2,
        set: "birthday-party",
        publishedAt: e.date,
        package: [],
        composite: { included: false, reason: "Separate consideration." },
        organization: "Organization",
        committee: "Committee",
        cycle: "2027",
        documents: [],
        proposals: [],
        baseTexts: {},
      },
    });
  });
  await page.goto("/#/birthday-party/reports/2027-draft-1");
  const later = page.getByText("A later edition exists:");
  await expect(later.getByRole("link", { name: "Draft 2" })).toHaveAttribute("href", "#/birthday-party/reports/2027-draft-2");
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll("style")].map((s) => s.textContent).join("")))
    .toContain("… · DRAFT — not for adoption");
  await later.getByRole("link", { name: "Draft 2" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("What the committee agrees on");
  await expect(later).toHaveCount(0);
});

test("on a phone the three views stand one to a row", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await patch(page, recommend);
  await page.goto("/#/birthday-party/reports");
  const views = page.getByRole("group", { name: "Document" }).locator("label");
  await expect(views).toHaveCount(3);
  const boxes = await views.evaluateAll((labels) => labels.map((l) => l.getBoundingClientRect().toJSON()));
  expect(boxes[1]!.top).toBeGreaterThanOrEqual(boxes[0]!.bottom);
  expect(boxes[2]!.top).toBeGreaterThanOrEqual(boxes[1]!.bottom);
  expect(new Set(boxes.map((b) => b.width)).size).toBe(1);
});

/** An amendment to #2 with no decision. */
const amend = (json: any) => {
  const two = proposal(json, "2");
  // Wording of its own: the same words as its parent's would count as already taken in.
  const edits = Object.fromEntries(
    Object.entries(two.edits as Record<string, [number, number, string[]][]>).map(([doc, list]) => [
      doc,
      list.map(([from, to, lines]) => [from, to, lines.map((l) => `${l} Also in writing.`)]),
    ]),
  );
  birthdayParty(json).proposals.push({
    ...two,
    id: "2.a1",
    number: 90,
    parentId: "2",
    edits,
    status: "pending",
    locked: false,
    statusHistory: [],
  });
};

test("the publish dialog names undecided amendments, and report text waiting for the chair", async ({ page }) => {
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    amend(json);
    birthdayParty(json).config.template = [{ heading: "Justification", role: "rationale", required: true }];
  });
  await page.route("**/api/passage-ideas/activity?*", (route) =>
    route.fulfill({ json: { items: [], ownComments: [], reportText: [{ proposal: "2", decision: 1 }] } }),
  );
  const { dialog, confirm } = await openPublish(page);
  await expect(dialog.getByText("Amendments not yet decided:").getByRole("link", { name: "#2.a1" })).toBeVisible();
  await expect(dialog.getByText("Report text waiting for you:").getByRole("link", { name: "#2" })).toHaveAttribute(
    "href",
    /#\/birthday-party\/p\/2\b/,
  );
  await expect(confirm).toBeEnabled();
});

test("a read of the waiting report text that fails says nothing and does not stop publishing", async ({ page }) => {
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    birthdayParty(json).config.template = [{ heading: "Justification", role: "rationale", required: true }];
  });
  let reads = 0;
  await page.route("**/api/passage-ideas/activity?*", (route) => {
    reads += 1;
    return route.fulfill({ status: 500, json: { error: "server" } });
  });
  const { dialog, confirm } = await openPublish(page);
  await expect.poll(() => reads).toBeGreaterThan(0);
  await expect(dialog.getByText("Report text waiting for you:")).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(confirm).toBeEnabled();
});

test("the amendment count leads to the chair's list, and the composite print has one head", async ({ page }) => {
  await signIn(page);
  await patch(page, (json) => {
    recommend(json);
    amend(json);
  });
  await page.goto("/#/birthday-party/reports");
  await page.getByRole("region", { name: "Where things stand" }).getByRole("link", { name: "1 amendment" }).click();
  await expect(page.getByRole("heading", { name: "Amendments still to settle" })).toBeFocused();
  const head = await page.evaluate(() => [...document.querySelectorAll("style")].map((s) => s.textContent).join(""));
  expect(head).toMatch(/@page composite \{[^@]*@top-left \{ content: "[^"]* · Unofficial full text as amended — not adopted text"/);
  expect(head).not.toContain("@top-center");
});

test("the report order sheet is wide and takes the screen's height", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await patch(page, (json) => {
    for (const p of birthdayParty(json).proposals)
      if (!p.parentId && p.state === "open") Object.assign(p, { status: "recommended", locked: true });
  });
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "Set report order" }).click();
  const sheet = page.getByRole("dialog", { name: "Set report order" });
  await expect(sheet.getByRole("button", { name: /only if there is time/ }).first()).toHaveAttribute("title", /only if there is time/);
  const box = (await sheet.boundingBox())!;
  expect(box.height).toBeGreaterThan(800 * 0.9);
  expect(box.width).toBeGreaterThan(800);
});
