import { expect, test, type Page } from "@playwright/test";
import { birthdayParty, mockWrites, ownerOf, patch, proposal, recordAction, signIn } from "./helpers";

// The proposal's page: the two forms of one line each (SPEC §5, §19), and where its parts stand on the screen.
const CHAIR = { name: "Ruth Chair", roles: { "birthday-party": "chair" } };
const MEMBER = { name: "Sam Member", roles: { "birthday-party": "member" } };
const decided = { status: "recommended", locked: true, statusHistory: [{ id: "80", status: "recommended", date: "2026-12-01" }] };
const reread = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("online")));

/** #2 decided, its chair's title form open; `move` changes the record from the next read on. */
async function titling(page: Page, answers: Parameters<typeof mockWrites>[1] = [], move: (p: any) => void = () => {}, live = false) {
  const sent = await mockWrites(page, answers);
  await signIn(page, CHAIR);
  let moved = false;
  const change = (json: any) => {
    const p = proposal(json, "2");
    Object.assign(p, decided);
    if (moved) {
      json.revision += 1;
      move(p);
    }
  };
  // `live`: served as the Worker serves it, so the page follows the record.
  if (live) {
    const json = await (await page.request.get("/data/snapshot.json")).json();
    await page.route("**/api/snapshot", (route) => {
      const copy = structuredClone(json);
      change(copy);
      return route.fulfill({ json: copy });
    });
  } else await patch(page, change);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Change title");
  const form = page.getByRole("dialog", { name: "Change title · #2" });
  return {
    sent,
    form,
    box: form.getByLabel("Title"),
    press: () => form.getByRole("button", { name: /^Change title/ }).click(),
    moveNext: () => void (moved = true),
  };
}

test("the chair changes the title of a decided proposal, and only the title is sent", async ({ page }) => {
  const { sent, form, box, press } = await titling(page);
  await box.fill("No more than four\nBoard terms\u200b");
  await press();
  await expect(form).toBeHidden();
  expect(sent.map((s) => [s.path, s.body])).toEqual([
    ["/api/proposal/5/title", { set: "birthday-party", expectedRev: 1, title: "No more than four Board terms" }],
  ]);
  await expect(page.locator(".toast")).toHaveText("Title changed.");
});

test("a refusal keeps the words, says what the title is now, and the next press goes against that", async ({ page }) => {
  const stale = { path: "/api/proposal/5/title", status: 409, json: { error: "stale-revision" }, times: 1 };
  const { sent, form, box, press, moveNext } = await titling(page, [stale], (p) =>
    Object.assign(p, { revision: 4, title: "The author’s title" }),
  );
  await box.fill("Four terms");
  moveNext();
  await press();
  await expect(form.getByRole("alert")).toContainText("Nothing was saved");
  await expect(form).toContainText("It is now “The author’s title”.");
  await expect(box).toHaveValue("Four terms");
  await form.getByRole("button", { name: "Change title anyway" }).click();
  await expect.poll(() => sent.map((s) => s.body["expectedRev"])).toEqual([1, 4]);
});

test("a vote opened under the form turns it off and leaves the words to copy", async ({ page }) => {
  const { form, box, moveNext } = await titling(
    page,
    [],
    (p) => Object.assign(p, { status: "pending", locked: true, statusHistory: [] }),
    true,
  );
  await box.fill("Four terms");
  moveNext();
  await reread(page);
  await expect(form).toContainText("The title can be changed once the vote is closed.");
  await expect(form.getByRole("button", { name: /^Change title/ })).toBeDisabled();
  await expect(box).toHaveValue("Four terms");
});

test("a lost answer closes the form over the page's recovery, and the words are there when it is opened again", async ({ page }) => {
  const { form, box, press } = await titling(page);
  await page.route("**/api/proposal/5/title", (route) => route.abort());
  await box.fill("Four terms");
  await press();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: "Check the record" }).click();
  await recordAction(page, "Change title");
  await expect(box).toHaveValue("Four terms");
  await expect(form).toContainText("These are the words you typed before.");
});

test("the words outlast a reload for the person who typed them, and are not shown to another", async ({ page }) => {
  const { form, box } = await titling(page);
  await box.fill("Four terms");
  await page.reload();
  await recordAction(page, "Change title");
  await expect(box).toHaveValue("Four terms");
  await page.route("**/api/session", (route) =>
    route.fulfill({ json: { ...CHAIR, admin: false, name: "Another Chair", activityOwner: ownerOf("other@example.org") } }),
  );
  await page.reload();
  await recordAction(page, "Change title");
  await expect(box).not.toHaveValue("Four terms");
  await form.getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate(() => sessionStorage.getItem("librecanon:form-draft"))).toBeNull();
});

test("an admin adds an outcome to a proposal the close left without one", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: "Marta Admin", admin: true, roles: { "birthday-party": "member" } });
  await patch(page, (json) =>
    Object.assign(proposal(json, "2"), {
      ...decided,
      state: "closed",
      stateHistory: [{ id: "90", event: "cycle-closed", by: "Marta Admin", date: "2026-12-31" }],
    }),
  );
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator(".head")).toContainText("No outcome recorded");
  await recordAction(page, "Add outcome");
  const form = page.getByRole("dialog", { name: "Add outcome · #2" });
  await expect(form.getByRole("button", { name: "Add outcome" })).toBeDisabled();
  await form.getByLabel("What became of it").fill("Adopted as recommended");
  await form.getByRole("button", { name: "Add outcome" }).click();
  await expect(form).toBeHidden();
  expect(sent.map((s) => [s.path, s.body])).toEqual([
    [
      "/api/admin/outcome",
      { set: "birthday-party", number: 5, event: 90, note: "Adopted as recommended", date: new Date().toLocaleDateString("en-CA") },
    ],
  ]);
});

test("where names are hidden only one's own comments can be withdrawn", async ({ page }) => {
  await signIn(page, MEMBER);
  await patch(page, (json) => {
    json.visibility = "redacted";
    proposal(json, "2").comments = [1, 2].map((id) => ({
      id,
      by: "Committee member",
      createdAt: "2026-12-01T10:00:00Z",
      body: `Comment ${id}`,
    }));
  });
  await page.route("**/api/passage-ideas/activity?*", (route) => route.fulfill({ json: { items: [], ownComments: [2] } }));
  await page.goto("/#/birthday-party/p/2");
  await expect(page.locator("#comment-2").getByRole("button", { name: "Withdraw comment" })).toBeVisible();
  await expect(page.locator("#comment-1").getByRole("button", { name: "Withdraw comment" })).toHaveCount(0);
});

test("on a tablet the action bar stays in view when the page grows under the comment box", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await signIn(page, MEMBER);
  let grown = false;
  await patch(page, (json) => {
    if (grown)
      proposal(json, "2").statusHistory = Array.from({ length: 12 }, (_, i) => ({
        id: `${80 + i}`,
        status: "pending",
        date: "2026-12-01",
        note: "Again",
      }));
  });
  await page.goto("/#/birthday-party/p/2");
  const bar = page.locator(".action-bar");
  await page.getByRole("heading", { name: /^Discussion/ }).evaluate((e) => e.scrollIntoView({ block: "start" }));
  await expect(page.locator("#comment-field")).toBeInViewport();
  await expect(bar).toBeInViewport({ ratio: 1 });
  grown = true;
  await reread(page);
  await expect(page.getByText("Again").first()).toBeAttached();
  await expect(bar).toBeInViewport({ ratio: 1 });
});

test("on a tablet a minority report's signers and Add my name come before its discussion", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await signIn(page, MEMBER);
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), decided);
    proposal(json, "2").minorityReport = { for: "1", declaredBy: "Pat", declaredAt: "2026-12-02T00:00:00Z", signers: [{ name: "Pat" }] };
  });
  await page.goto("/#/birthday-party/p/2");
  await expect(page.getByRole("heading", { name: "Answers #1" })).toBeVisible();
  const add = page.getByRole("region", { name: "Signers" }).getByRole("button", { name: "Add my name" });
  const discussion = page.getByRole("heading", { name: /^Discussion/ });
  expect((await add.boundingBox())!.y).toBeLessThan((await discussion.boundingBox())!.y);
  await add.click();
  await expect(page.getByRole("dialog", { name: "Add your name to the minority report on #1" })).toBeVisible();
});

test("after Update a line stands where the button was and has the focus", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, CHAIR);
  let updated = false;
  await patch(page, (json) => {
    const p = proposal(json, "2");
    if (updated) Object.assign(p, { revision: 2, restatedAt: "2026-12-12T00:00:00Z" });
    else p.behind = { onto: "adopted", result: "rebased" };
  });
  await page.goto("/#/birthday-party/p/2");
  const update = page
    .getByRole("complementary", { name: "Actions and history" })
    .getByRole("button", { name: "Update to the current text" });
  await expect(update).toBeVisible();
  updated = true;
  await update.click();
  const line = page.getByText(/^Restated on the adopted text/);
  await expect(line).toBeFocused();
  await expect(line).toBeInViewport();
  await expect(page.locator(".actions", { has: line })).toBeVisible();
});

test("the chair starts the meeting on this item, in the text", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/2");
  await page.getByRole("button", { name: "Start meeting on this item" }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/text/);
  await expect(page.locator(".meeting-bar .what")).toContainText("#2");
});

test("Edit stands second for the author, and the others on the passage are named with a way to read them together", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const doc = set.documents[0];
    const at = doc.base.text.split("\n").findIndex((l: string) => l.startsWith("This body is called"));
    proposal(json, "2").author = MEMBER.name;
    proposal(json, "2").edits = { [doc.id]: [[at, at, ["It meets in public."]]] };
    proposal(json, "3").edits = { [doc.id]: [[at + 1, at + 1, ["It keeps minutes."]]] };
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/2");
  const rail = page.getByRole("region", { name: "Take part and read" }).locator(".actions > button");
  await expect(rail.nth(0)).toHaveText("Comment");
  await expect(rail.nth(1)).toHaveText("Edit");
  await expect(page.locator(".head")).toContainText(/#3 \(still to decide\)\s*also changes this/);
});

test("the revisions of a proposal whose reasons alone were saved again run without a gap", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "2"), { revision: 4, wordingRevision: 2, revisedAt: "2026-12-03T10:00:00Z" }));
  await page.route("**/api/proposal-wording?*", (route) =>
    route.fulfill({
      json: [
        { rev: 2, reason: "submit", by: "Pat", date: "2026-12-01T10:00:00Z" },
        { rev: 3, reason: "edit", by: "Pat", date: "2026-12-03T10:00:00Z", same: true },
        { rev: 4, reason: "title", by: "Ruth", date: "2026-12-04T10:00:00Z", same: true, was: "The old title" },
      ],
    }),
  );
  await page.goto("/#/birthday-party/p/2");
  await page.getByRole("button", { name: "Show every revision" }).click();
  const list = page.getByRole("list", { name: "Revisions" });
  await expect(list.locator("strong")).toHaveText([
    "Revision 2 · filed",
    "Revision 3 · reasons or other details changed",
    "Revision 4 · title changed by the chair: was “The old title”",
  ]);
  await expect(page.getByText("Revision 1 was the author’s draft before filing and is not shown.")).toBeVisible();
  await expect(list.getByRole("button")).toHaveCount(0);
});

test("a list of revisions left open stays open when something else in the record changes", async ({ page }) => {
  let changed = false;
  let reads = 0;
  const json = await (await page.request.get("/data/snapshot.json")).json();
  await page.route("**/api/snapshot", (route) => {
    const copy = structuredClone(json);
    Object.assign(proposal(copy, "2"), { revision: 2, wordingRevision: 2, revisedAt: "2026-12-03T10:00:00Z" });
    if (changed) {
      copy.revision += 1;
      proposal(copy, "3").title = "Another title";
    }
    return route.fulfill({ json: copy });
  });
  await page.route("**/api/proposal-wording?*", (route) => {
    reads += 1;
    return route.fulfill({
      json: [
        { rev: 1, reason: "submit", by: "Pat", date: "2026-12-01T10:00:00Z" },
        { rev: 2, reason: "edit", by: "Pat", date: "2026-12-03T10:00:00Z" },
      ],
    });
  });
  await signIn(page, MEMBER);
  await page.goto("/#/birthday-party/p/2");
  await page.getByRole("button", { name: "Show every revision" }).click();
  const list = page.getByRole("list", { name: "Revisions" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await list.getByRole("button").focus();
  const before = reads;
  changed = true;
  const read = page.waitForResponse("**/api/snapshot");
  await reread(page);
  await read;
  await page.waitForTimeout(300); // longer than drawing the new record takes
  await expect(list.getByRole("button")).toBeFocused();
  expect(reads).toBe(before);
});
