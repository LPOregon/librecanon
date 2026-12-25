import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { failSnapshot, birthdayParty, mockRoster, mockWrites, patch, proposal, anyButton, recordAction, signIn, openMore } from "./helpers";

/** Who wrote the seeded proposals, so the person is their author and may edit them. */
const AUTHOR = "Wren Ashby";

test("open one, see the proposed wording", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByRole("heading", { level: 1, name: "Waiting period for voting members" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wording", exact: true })).toBeVisible();
  await expect(page.getByText("Proposed wording", { exact: true })).toHaveCount(1);
  await expect(page.locator(".doc .hunk").first()).toContainText("forty-five days");
  await expect(page.locator(".doc .hunk").first()).toBeVisible();
  await expect(page.locator(".doc").getByRole("heading", { name: /^Article I – Name/ })).toHaveCount(0);
});

test("both conflicting proposals link to their combination", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const line = set.documents[0].base.text.split("\n").findIndex((s: string) => s.startsWith("This body is called"));
    for (const p of set.proposals) p.edits = {};
    proposal(json, "2").edits = { bylaws: [[line, line + 1, ["This body is called the Second Party."]]] };
    proposal(json, "3").edits = { bylaws: [[line, line + 1, ["We call this body the Third Party."]]] };
  });
  await page.goto("/#/birthday-party/p/2");
  await expect(page.getByRole("link", { name: "Conflicts with #3" })).toHaveAttribute("href", "#/birthday-party/combine?sel=2,3&glance=1");
  await page.goto("/#/birthday-party/p/3");
  await expect(page.getByRole("link", { name: "Conflicts with #2" })).toHaveAttribute("href", "#/birthday-party/combine?sel=3,2&glance=1");
});

test("suggest wording opens the affected proposal passage", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({
      json: {
        dataVersion: 1,
        idea: null,
        revision: 1,
        wordingFrom: 1,
        currentRevision: 1,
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
  await expect(sheet.getByLabel("Replacement wording")).toHaveValue(/forty-five days prior to.*forty-five days before/s, {
    timeout: 3_000,
  });
  await expect(sheet.getByText("Proposal #4.2 · Waiting period for voting members")).toBeVisible();
  await expect(sheet.getByText(/Article XI.*Revision 1/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Save suggested wording" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Change target" }).click();
  await sheet.getByRole("searchbox", { name: "Find a passage" }).fill("sustaining members");
  await sheet
    .getByRole("button", { name: /sustaining members/ })
    .first()
    .click();
  await sheet.getByRole("button", { name: "Use selected wording" }).click();
  await expect(sheet.getByLabel("Replacement wording")).toHaveValue(/^sustaining members$/i);
  await expect(sheet.getByText("Previous target", { exact: false })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Save suggested wording" })).toBeDisabled();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("button", { name: "Suggest wording", exact: true })).toBeFocused();
});

test("wording comparison offers retry on a connection failure and reports an Access refusal", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("librecanon:activity:public:birthday-party:1", JSON.stringify({ wording: 1 })));
  await patch(page, (snapshot) => Object.assign(proposal(snapshot, "1"), { wordingRevision: 2 }));
  let expired = false;
  await page.route("**/api/proposal-wording?*", (route) =>
    expired
      ? route.fulfill({ status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/example" } })
      : route.abort(),
  );
  await page.goto("/#/birthday-party/p/1?activity=wording");
  const sheet = page.getByRole("dialog", { name: "Wording changes · revisions 1 to 2" });
  await expect(sheet.getByText("Couldn’t compare the two revisions.")).toBeVisible();
  expired = true;
  await sheet.getByRole("button", { name: "Retry" }).click();
  await expect(sheet.getByRole("status")).toHaveText("You need access to both revisions to compare their wording.");
  await expect(sheet.getByRole("button", { name: "Retry" })).toHaveCount(0);
});

test("a corrected proposal lists its revisions and opens the wording between two of them", async ({ page }) => {
  await patch(page, (snapshot) => Object.assign(proposal(snapshot, "1"), { wordingRevision: 3 }));
  let asked = 0;
  await page.route("**/api/proposal-wording?*", (route) => {
    asked += 1;
    if (!route.request().url().includes("revisions=1"))
      return route.fulfill({
        json: [
          { changes: [], blanks: {} },
          { changes: [], blanks: {} },
        ],
      });
    return asked === 1
      ? route.abort()
      : route.fulfill({
          json: [
            { rev: 1, reason: "file", by: "Pat Proposer", date: "2026-11-16T18:00:00Z" },
            { rev: 3, reason: "edit", by: "Pat Proposer", date: "2026-11-18T18:00:00Z" },
          ],
        });
  });
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("button", { name: "Show every revision" }).click();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Revision 1 · filed")).toBeVisible();
  await expect(page.getByText("Revision 3 · wording edited")).toBeVisible();
  await expect(page.getByText("18 Nov 2026, 18:00 UTC")).toBeVisible();
  await expect(page.getByText("one that changed only the title or the written sections is not listed here")).toBeVisible();
  await page.getByRole("button", { name: "View wording changes, revision 3" }).click();
  await expect(page.getByRole("dialog", { name: "Wording changes · revisions 1 to 3" })).toBeVisible();
});

test("sign-out closes an open wording comparison before a pending response arrives", async ({ page }) => {
  const owner = createHash("sha256").update("e2e@example.org").digest("hex");
  await page.addInitScript(
    (owner) => localStorage.setItem(`librecanon:activity:${owner}:birthday-party:1`, JSON.stringify({ wording: 1 })),
    owner,
  );
  await signIn(page);
  await patch(page, (snapshot) => Object.assign(proposal(snapshot, "1"), { wordingRevision: 2 }));
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/proposal-wording?*", async (route) => {
    await pending;
    await route.fulfill({
      json: [
        { changes: [], blanks: {} },
        { changes: [], blanks: {} },
      ],
    });
  });
  const requested = page.waitForRequest("**/api/proposal-wording?*");
  await page.goto("/#/birthday-party/p/1");
  await page.getByRole("link", { name: "Wording changed · rev 2" }).click();
  const sheet = page.getByRole("dialog", { name: "Wording changes · revisions 1 to 2" });
  await requested;
  try {
    await expect(sheet).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "librecanon:sign-out", newValue: "sign-out" })));
    await expect(sheet).toBeHidden();
    const response = page.waitForResponse("**/api/proposal-wording?*");
    release();
    await response;
    await expect(page.getByRole("button", { name: "Mark wording read" })).toHaveCount(0);
  } finally {
    release();
  }
});

test("changed passage is one paragraph, struck before added", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByText("Redline", { exact: true }).click();
  const para = page.locator(".doc .hunk p", { has: page.locator("del") }).first();
  await expect(para.locator("del", { hasText: "registered" })).toHaveCount(1);
  await expect(para.locator("ins", { hasText: "forty-five" })).toHaveCount(1);
  // Where struck and added text meet, the struck text comes first, a space apart (so copied text is not "fourthree").
  const meet = await para.evaluate((p) => {
    const next = (el: Element, space: boolean) => {
      let n = el.nextSibling;
      const skip = (t: string) => (space ? t === " " || !t : !t);
      while (n && (n.nodeType === Node.COMMENT_NODE || (n.nodeType === Node.TEXT_NODE && skip(n.textContent ?? "")))) n = n.nextSibling;
      return n instanceof HTMLElement ? n.tagName : "";
    };
    return {
      delThenIns: [...p.querySelectorAll("del")].filter((d) => next(d, true) === "INS").length,
      insThenDel: [...p.querySelectorAll("ins")].filter((i) => next(i, false) === "DEL").length,
    };
  });
  expect(meet.delThenIns).toBeGreaterThan(0);
  expect(meet.insThenDel).toBe(0);
});

test("hunk note omits the proposal's own attribution", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.2");
  const note = page.locator(".doc .hunk > .note").first();
  await expect(note.getByRole("link", { name: "#4.2" })).toHaveCount(0);
  await expect(note).toHaveCount(0);
});

test("blank is a slot; the picker lives in the note", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.1");
  const hunk = page.locator(".doc .hunk", { has: page.locator(".blank") }).first();
  await expect(hunk.locator(".blank.is-empty")).toContainText("X");
  await hunk.locator(".note select").selectOption("10");
  await expect(hunk.locator(".blank:not(.is-empty)")).toContainText("10");
});

test("amendment redline can compare with parent or current text", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).documents[0].base.text = "# Rules\n## Article\nOld wording.\n";
    proposal(json, "4.0").edits = { bylaws: [[2, 3, ["Parent wording."]]] };
    proposal(json, "4.2").parentId = "4.0";
    proposal(json, "4.2").edits = { bylaws: [[2, 3, ["Child wording."]]] };
  });
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByText("Redline", { exact: true }).click();
  await expect(page.getByRole("group", { name: "Compare against" })).toBeVisible();
  await expect(page.locator(".doc del")).toContainText("Parent");
  await page.getByText("vs current text", { exact: true }).click();
  await expect(page.locator(".doc del")).toContainText("Old");
});

for (const [passage, label, hunkWording] of [
  ["Selected passage.", "Propose a change"],
  ["Parent insertion.", "Amend #4.0"],
  ["Selected passage.", "Amend #4.2", "New last."],
] as const) {
  test(`expanded parent-relative text opens "${passage}" with "${label}"`, async ({ page }) => {
    await signIn(page, { name: "Member", roles: { "birthday-party": "member" } });
    await patch(page, (json) => {
      birthdayParty(json).documents[0].base.text = "# Rules\n## Article\nFirst.\n\nSelected passage.\n\nLast.\n";
      const insertion = [4, 4, ["Parent insertion.", ""]];
      proposal(json, "4.0").edits = { bylaws: [insertion] };
      Object.assign(proposal(json, "4.2"), {
        parentId: "4.0",
        edits: { bylaws: [[2, 3, ["New first."]], insertion, [6, 7, ["New last."]]] },
      });
    });
    await page.goto("/#/birthday-party/p/4.2");
    await page.getByText("Redline", { exact: true }).click();
    await page.locator(".doc .gap").click();
    const line = page.locator(".doc .line").filter({ hasText: passage });
    if (hunkWording) {
      await line.evaluate((el) => {
        const hunk = [...el.closest(".doc")!.querySelectorAll(".hunk")].at(-1)!;
        const range = document.createRange();
        range.setStart(el, 0);
        range.setEndAfter(hunk.querySelector("ins")!);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
        hunk.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      });
    } else {
      await line.dblclick();
    }
    if (label.startsWith("Amend")) await openMore(page);
    const action = page.locator(".selection-menu").getByRole("button", { name: label, exact: true });
    await action.click({ timeout: 5000 });
    await expect(page.getByRole("dialog", { name: label }).getByLabel("Your wording").first()).toHaveValue(hunkWording ?? passage);
  });
}

test("a deleted passage is identified in proposed wording", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").edits = { bylaws: [[300, 301, []]] };
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByText("Passage removed.")).toBeVisible();
});

const aside = (page: Page) => page.getByRole("complementary", { name: "Actions and history" });

test("header: back link, id beside the title, meta line", async ({ page }) => {
  await page.goto("/#/birthday-party/p/8");
  await expect(page.getByRole("link", { name: "← Proposals" })).toHaveAttribute("href", "#/birthday-party");
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText("#8");
  await expect(page.getByRole("main").getByText("#8", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("main").getByText("Rowan Tull")).toBeVisible();
  await expect(page.getByText("Proposer:")).toHaveCount(0);
});

test("relations: alternatives in the meta line and as rows", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.0");
  await expect(page.getByText(/alternative:/)).toBeVisible();
  const rows = page.locator("section", { has: page.getByRole("heading", { name: "Alternatives" }) }).locator("ul.rows > li");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link", { name: /Require a minimum turnout to nominate/ })).toHaveAttribute("href", "#/birthday-party/p/4.1");
});

test("amendments are rows on the parent; the amendment names its parent", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, status: "pending" });
  });
  await page.goto("/#/birthday-party/p/1");
  const rows = page.locator("section", { has: page.getByRole("heading", { name: "Amendments" }) }).locator("ul.rows > li");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link")).toHaveAttribute("href", "#/birthday-party/p/1a");
  await expect(rows).toContainText("Pending");
  await page.goto("/#/birthday-party/p/1a");
  await expect(page.getByText(/amends/)).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "#1", exact: true })).toHaveAttribute("href", "#/birthday-party/p/1");
});

test("sections with nothing in them are absent", async ({ page }) => {
  await page.goto("/#/birthday-party/p/2");
  await expect(page.getByRole("heading", { name: "Amendments" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Alternatives" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Blanks" })).toHaveCount(0);
  await expect(page.getByText("No comments yet.")).toBeVisible();
  await expect(page.locator(".timeline")).toHaveCount(0);
});

test("not joined: no actions, one way in", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.2");
  for (const name of ["Comment", "Amend", "Edit", "Set status", "Withdraw", "Post comment"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(aside(page).getByRole("button", { name: "Sign in to take part" })).toBeVisible();
  await expect(page.getByLabel("Add a comment")).toHaveCount(0);
});

test("joined actions: one gold button, Comment focuses the field", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  for (const name of ["Comment", "Amend", "Edit", "Withdraw", "Other actions"]) {
    await expect(aside(page).getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(anyButton(aside(page), "Set status")).toHaveCount(1); // behind "Other actions"
  await expect(aside(page).getByRole("button", { name: /^Fold into/ })).toHaveCount(0);
  await expect(page.locator(".btn.is-primary").filter({ visible: true })).toHaveCount(1);
  await aside(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toBeFocused();
});

test("the author withdraws another member's signed declaration and can edit again", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR, roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), { locked: true, status: "recommended", statusHistory: [{ id: "1", status: "recommended" }] });
    const draft = proposal(json, "4.2");
    if (sent.some((s) => s.path === `/api/proposal/${draft.number}/minority-report` && s.body.action === "undeclare")) return;
    draft.minorityReport = {
      for: "1",
      declaredAt: "2026-12-12T00:00:00Z",
      declaredBy: "Dee Declarer",
      signers: [{ name: "Dee Declarer" }, { name: "Sam Signer" }],
    };
  });
  await page.goto("/#/birthday-party/p/4.2");
  const edit = aside(page).getByRole("button", { name: "Edit", exact: true });
  const withdraw = aside(page).getByRole("button", { name: "Withdraw the declaration" });
  await expect(withdraw).toBeVisible();
  await expect(edit).toHaveCount(0);
  let warning = "";
  page.once("dialog", (dialog) => {
    warning = dialog.message();
    return dialog.dismiss();
  });
  await withdraw.click();
  expect(warning).toMatch(/remove all signatures/i);
  expect(sent).toHaveLength(0);
  page.once("dialog", (dialog) => dialog.accept());
  await withdraw.click();
  await expect(edit).toBeVisible();
  expect(sent.map((s) => s.body)).toEqual([{ set: "birthday-party", action: "undeclare" }]);
});

test("Edit opens the editor on this proposal", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(editor.getByRole("button", { name: "Save edit" })).toBeVisible();
  await expect(editor.getByLabel("Title")).toHaveValue("Waiting period for voting members");
});

test("posting a comment clears the field and says so", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const post = page.getByRole("button", { name: "Post comment" });
  await expect(post).toBeDisabled();
  await expect(page.getByLabel("Add a comment")).toHaveAccessibleDescription(
    "A comment shows support or concern; it is not a proposal and can’t be voted on.",
  );
  await expect(page.getByText(/comment are permanent/i)).toHaveCount(1);
  await page.getByLabel("Add a comment").fill("Thirty is workable.");
  await post.click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.path).toBe("/api/comment");
  expect(sent[0]!.body).toEqual({ set: "birthday-party", number: 9, body: "Thirty is workable." });
});

test("withdrawal toast clears the phone action bar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Withdraw #4.2" }).click();
  const toast = page.locator(".toast");
  await expect(toast).toHaveText("Withdrawn.");
  const bar = page.locator(".action-bar");
  await expect(bar).toContainText("Read in context");
  expect(await toast.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThan(
    await bar.evaluate((el) => el.getBoundingClientRect().top),
  );
});

test("withdraw asks first", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await expect(dlg).toContainText("It stays in the record, marked withdrawn");
  await dlg.getByRole("button", { name: "Keep it" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Withdrawn." })).toHaveCount(0);
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await dlg.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Withdrawn." })).toContainText("Withdrawn.");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.path).toBe("/api/proposal/9/withdraw");
  // The revision the person was looking at, so a change that landed meanwhile is a 409, not a silent withdrawal.
  expect(sent[0]!.body).toEqual({
    set: "birthday-party",
    action: "withdraw",
    expectedRev: 1,
    date: new Date().toLocaleDateString("en-CA"),
  });
});

test("record the committee's decision from the sheet", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Record the committee's decision", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Record the committee's decision" });
  await expect(dlg).not.toHaveClass(/is-wide/);
  expect((await dlg.boundingBox())!.width).toBeLessThanOrEqual(640);
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByLabel(/^Note \(optional\)/).fill("After discussion.");
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
  await dlg.getByLabel(/^Yes\b/).fill("7");
  await dlg.getByLabel(/^No\b/).fill("2");
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Decision recorded." })).toContainText("Decision recorded.");
  expect(sent[0]!.path).toBe("/api/status");
  expect(sent[0]!.body).toEqual({
    set: "birthday-party",
    number: 9,
    event: "status",
    status: "recommended",
    expectedRev: 1,
    asAmended: false,
    date: new Date().toLocaleDateString("en-CA"),
    note: "After discussion.",
    tally: { yes: 7, no: 2, abstain: 0 },
  });
});

test("a decision has no manner until one is chosen; by consensus sends no count, roll or consent", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Record the committee's decision", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Record the committee's decision" });
  await expect(dlg.getByRole("group", { name: "How it was decided" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await dlg.getByLabel("Status").selectOption("recommended");
  await expect(dlg.getByRole("button", { name: "Record decision" })).toBeDisabled();
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("By consensus").click();
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect(dlg).toBeHidden();
  expect(sent[0]!.path).toBe("/api/status");
  expect(sent[0]!.body).toEqual({
    set: "birthday-party",
    number: 9,
    event: "status",
    status: "recommended",
    expectedRev: 1,
    asAmended: false,
    date: new Date().toLocaleDateString("en-CA"),
    consensus: true,
  });
});

test("the history says a decision was by consensus, and the Wording timeline shows agreed wording with both revisions", async ({
  page,
}) => {
  const w = (boundRev: number) => ({ boundRev, baseShas: {}, blanks: {}, edits: null });
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), {
      locked: true,
      status: "recommended",
      revision: 2,
      statusHistory: [
        { id: "9", status: "recommended", date: "2026-11-12", by: "Chris Chair", consensus: true, boundRev: 2, wording: w(2) },
      ],
      considerationHistory: [
        { action: "begin", boundRev: 1, wording: w(1), by: "Chris Chair", date: "2026-11-10" },
        {
          action: "agree",
          boundRev: 2,
          wording: w(2),
          fromRev: 1,
          fromWording: w(1),
          by: "Chris Chair",
          date: "2026-11-11",
          authorization: "Agreed aloud.",
        },
      ],
    });
  });
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  // The chip on the status, and the history line that carries the manner.
  await expect(page.locator(".chip", { hasText: "by consensus" }).first()).toBeVisible();
  await expect(aside(page).getByRole("list").filter({ hasText: "Recommended · by consensus" })).toBeVisible();
  const wording = aside(page).getByRole("list", { name: "Wording" });
  await expect(wording.getByText("Wording agreed by consensus · revision 1 → 2")).toBeVisible();
  await expect(wording.getByText("Agreed aloud.")).toBeVisible();
  await wording.getByRole("button", { name: "View earlier wording, revision 1" }).click();
  await expect(page.getByRole("dialog", { name: "Earlier wording · revision 1" })).toBeVisible();
  await page.getByRole("dialog", { name: "Earlier wording · revision 1" }).getByRole("button", { name: "Close" }).last().click();
  await wording.getByRole("button", { name: /^View wording, revision 2/ }).click();
  await expect(page.getByRole("dialog", { name: "Wording agreed · revision 2" })).toBeVisible();
});

test("the status sheet starts from the current status each time it opens", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const open = () => aside(page).getByRole("button", { name: "Record the committee's decision", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Record the committee's decision" });
  const fields = [/^Note \(optional\)/, /^Ballot reference \(optional\)/, /^Yes\b/, /^No\b/, /^Abstentions\b/] as const;
  const today = new Date().toLocaleDateString("en-CA");
  await open();
  const initial = await dlg.getByLabel("Status").inputValue();
  const empty = async () => {
    await expect(dlg.getByRole("group", { name: "How it was decided" }).getByRole("radio", { checked: true })).toHaveCount(0); // nothing is preselected
    await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
    await expect(dlg.getByLabel("Status")).toHaveValue(initial);
    await expect(dlg.getByLabel("Date decided")).toHaveValue(today);
    for (const f of fields) await expect(dlg.getByLabel(f)).toHaveValue("");
  };
  const fill = async () => {
    await dlg.getByLabel("Status").selectOption("recommended");
    await dlg.getByLabel("Date decided").fill("2026-01-02");
    await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
    for (const f of fields) await dlg.getByLabel(f).fill("1");
  };
  await fill();
  await dlg.getByLabel("Date decided").fill("2099-01-01");
  await expect(dlg.getByLabel("Date decided")).toHaveAccessibleDescription(/Date decided must be between/);
  await expect(dlg.getByRole("button", { name: "Record decision" })).toBeDisabled();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await open();
  await empty();
  await fill();
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Decision recorded." })).toContainText("Decision recorded.");
  await open();
  await empty();
});

test("focus returns to Set status once the status is saved", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Set status");
  await page.getByRole("dialog", { name: "Set status" }).getByRole("button", { name: "Set status" }).click();
  // The item is inside the closed menu and was disabled while the write ran, so focus lands on the menu's button once it is done.
  await expect(aside(page).getByRole("button", { name: "Other actions", exact: true })).toBeFocused();
});

test("focus returns to Record the committee's decision once it is saved", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const opener = aside(page).getByRole("button", { name: "Record the committee's decision", exact: true });
  await opener.click();
  const dlg = page.getByRole("dialog", { name: "Record the committee's decision" });
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
  for (const f of [/^Yes\b/, /^No\b/, /^Abstentions\b/]) await dlg.getByLabel(f).fill("1");
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect(opener).toBeFocused(); // disabled while the write runs, so focus can only be there once it is done
});

test("a refused status keeps what was typed for the next open", async ({ page }) => {
  await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "stale-revision" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const dlg = page.getByRole("dialog", { name: "Set status" });
  await recordAction(page, "Set status");
  await dlg.getByLabel("Note").fill("Still here.");
  await dlg.getByRole("button", { name: "Set status" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this since you opened it");
  await expect(aside(page).getByRole("button", { name: "Other actions", exact: true })).toBeFocused(); // a refused write hands focus back too
  await recordAction(page, "Set status");
  await expect(dlg.getByLabel("Note")).toHaveValue("Still here.");
});

test("40 configured statuses stay off the list and remain searchable in the status form", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    for (let n = set.config.statuses.length + 1; n <= 40; n++) {
      set.config.statuses.push({ id: `review-${n}`, label: `Review stage ${n}`, applies_to: ["proposal"] });
    }
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party");
  await expect(page.getByRole("button", { name: /^Filter by status|^Review stage/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Awaiting decision 18" })).toBeVisible();

  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Other actions", exact: true }).press("Enter");
  await aside(page).getByRole("button", { name: "Set status", exact: true }).press("Enter");
  const form = page.getByRole("dialog", { name: "Set status" });
  await form.getByLabel("Note").fill("Keep this status note.");
  const status = form.getByRole("button", { name: /^Status / });
  await status.press("Enter");
  const formSearch = page.getByRole("searchbox", { name: "Find a status" });
  await formSearch.fill("stage 40");
  await formSearch.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(status).toBeFocused();
  await form.getByRole("button", { name: "Set status", exact: true }).press("Enter");
  await expect
    .poll(() => sent.map((s) => s.body))
    .toContainEqual(expect.objectContaining({ status: "review-40", note: "Keep this status note." }));
});

test("the busy guard refuses a second write while one is in flight", async ({ page }) => {
  const sent: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(new URL(route.request().url()).pathname);
    await held;
    return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  await signIn(page); // a chair
  await page.goto("/#/birthday-party/p/4.2");
  const mark = anyButton(aside(page), "Mark under consideration");
  await recordAction(page, "Mark under consideration");
  await expect(mark).toBeDisabled();
  // The attribute is not the guard: lift it and click again, as a fast double click could before the re-render.
  await mark.evaluate((b: HTMLButtonElement) => {
    b.disabled = false;
    b.click();
  });
  await expect(page.getByRole("alert")).toContainText("Wait for the last change to finish");
  release();
  await expect(page.getByRole("status").filter({ hasText: "Marked under consideration." })).toContainText("Marked under consideration.");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test("Mark under consideration with nothing decided above sends at once, with no sheet and no note", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Mark under consideration");
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toEqual({
    set: "birthday-party",
    number: expect.any(Number),
    event: "consider",
    expectedRev: expect.any(Number),
    reopens: [],
    date: new Date().toLocaleDateString("en-CA"),
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Mark under consideration refused for another reason shows that reason and opens no sheet", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/status", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 409, json: { error: "stale-revision" } }) : route.fallback(),
  );
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Mark under consideration");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/** #1 and its amendment #2, each decided when its flag says so at the moment the snapshot is read (the page re-reads it after these refusals). */
const pair = (page: Page, now: { parent: boolean; own: boolean }) =>
  patch(page, (json) => {
    const parent = proposal(json, "1");
    if (now.parent)
      Object.assign(parent, {
        locked: true,
        status: "recommended",
        statusHistory: [{ id: "41", status: "recommended", tally: { yes: 3, no: 1, abstain: 0 } }],
      });
    const amendment = proposal(json, "2");
    Object.assign(amendment, {
      parentId: "1",
      depth: 1,
      locked: now.own,
      status: now.own ? "adopted" : "pending",
      statusHistory: now.own ? [{ id: "40", status: "adopted", tally: { yes: 4, no: 0, abstain: 0 } }] : [],
    });
  });
const refuseOnce = (page: Page, error: string) => mockWrites(page, [{ path: "/api/status", status: 409, json: { error }, times: 1 }]);

test("Mark under consideration refused because a decision above landed meanwhile reads the record again and asks for the note", async ({
  page,
}) => {
  const now = { parent: false, own: false };
  await pair(page, now);
  const sent = await refuseOnce(page, "parent-decided");
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await expect(anyButton(stageZone(page), "Mark under consideration")).toHaveCount(1); // the record is read
  now.parent = true; // landed in another tab
  await recordAction(page, "Mark under consideration");
  const dlg = page.getByRole("dialog", { name: "Mark #2 under consideration?" });
  await expect(dlg).toContainText("This also reopens the decision on #1");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await dlg.getByLabel("Note").fill("Agreed to take it up.");
  await dlg.getByRole("button", { name: "Mark under consideration", exact: true }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.body).toMatchObject({ note: "Agreed to take it up.", reopens: [41] });
});

test("Mark under consideration refused because the decisions above changed, and none stands now, opens no sheet and says to mark it again", async ({
  page,
}) => {
  const now = { parent: true, own: false };
  await pair(page, now);
  await refuseOnce(page, "reopen-changed");
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Mark under consideration");
  const dlg = page.getByRole("dialog", { name: "Mark #2 under consideration?" });
  await dlg.getByLabel("Note").fill("Agreed to take it up.");
  now.parent = false;
  await dlg.getByRole("button", { name: "Mark under consideration", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Nothing above it is decided now. Mark it under consideration again.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Mark under consideration refused as changed because another chair took it up first says so, not to mark it again", async ({
  page,
}) => {
  const now = { parent: true, own: false };
  await pair(page, now);
  await refuseOnce(page, "reopen-changed");
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Mark under consideration");
  const dlg = page.getByRole("dialog", { name: "Mark #2 under consideration?" });
  await dlg.getByLabel("Note").fill("Agreed to take it up.");
  Object.assign(now, { parent: false, own: true });
  await dlg.getByRole("button", { name: "Mark under consideration", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("It is already under consideration or decided.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a reopening refused as changed says so when the record cannot be read again, and opens no sheet", async ({ page }) => {
  await pair(page, { parent: true, own: false });
  await refuseOnce(page, "reopen-changed");
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Mark under consideration");
  const dlg = page.getByRole("dialog", { name: "Mark #2 under consideration?" });
  await dlg.getByLabel("Note").fill("Agreed to take it up.");
  await failSnapshot(page);
  await dlg.getByRole("button", { name: "Mark under consideration", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("The record could not be read again. Reload the page before trying again.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Undo refused because a decision above appeared shows the sheet again, saying why, on the decisions that stand now, with the note kept", async ({
  page,
}) => {
  const now = { parent: false, own: true };
  await pair(page, now);
  const sent = await refuseOnce(page, "reopen-changed");
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Undo this decision");
  const dlg = page.getByRole("dialog", { name: "Undo the decision on #2?" });
  await expect(dlg).not.toContainText("also reopens");
  await dlg.getByLabel("Note").fill("Motion to reconsider carried.");
  now.parent = true;
  await dlg.getByRole("button", { name: "Undo this decision" }).click();
  await expect(dlg.getByRole("alert")).toContainText(
    "The decisions this would reopen changed. Review the updated list, then confirm again.",
  );
  await expect(dlg).toContainText("This also reopens the decision on #1");
  await expect(dlg.getByLabel("Note")).toHaveValue("Motion to reconsider carried.");
  expect(sent[0]!.body).toMatchObject({ reconsidersEventId: 40, reopens: [] });
  await dlg.getByRole("button", { name: "Undo this decision" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.body).toMatchObject({ reconsidersEventId: 40, reopens: [41] });
});

test("Undo refused as changed when its own decision no longer stands says so and opens no sheet", async ({ page }) => {
  const now = { parent: true, own: true };
  await pair(page, now);
  await refuseOnce(page, "reopen-changed");
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Undo this decision");
  const dlg = page.getByRole("dialog", { name: "Undo the decision on #2?" });
  await dlg.getByLabel("Note").fill("Motion to reconsider carried.");
  now.own = false;
  await dlg.getByRole("button", { name: "Undo this decision" }).click();
  await expect(page.getByRole("alert")).toContainText("Its decision no longer stands, so there is nothing to undo.");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a write whose result cannot be known says so and is not repeated", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await dlg.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("alert")).toContainText("could not be confirmed");
  expect(sent).toHaveLength(1);
});

test("a refused write says why in plain words", async ({ page }) => {
  await mockWrites(page, [{ path: /withdraw$/, status: 409, json: { error: "stale-revision" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this since you opened it");
});

test("fold appears for a foldable amendment, and asks before it writes", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).config.statuses.find((s: { id: string }) => s.id === "adopted").enables_fold = true;
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, status: "adopted" });
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/1a");
  await aside(page).getByRole("button", { name: "Fold into #1" }).click();
  // Folding rewrites the parent, so it asks first and shows the wording that moves.
  const dlg = page.getByRole("dialog", { name: "Fold #1a into #1?" });
  await expect(dlg.locator(".doc .hunk").first()).toBeVisible();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  expect(sent).toHaveLength(0);
  await aside(page).getByRole("button", { name: "Fold into #1" }).click();
  await dlg.getByRole("button", { name: "Fold into #1" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toBe("/api/proposal/2/fold");
});

test("a proposal its cycle closed says what became of it, links the one it was carried as, and is not called out of date", async ({
  page,
}) => {
  await patch(page, (json) => {
    const old = proposal(json, "2");
    Object.assign(old, { state: "closed", behind: { onto: "adopted", result: "rebased" } });
    old.stateHistory.push({
      event: "cycle-closed",
      by: "Admin",
      date: "2027-06-30",
      note: `Failed; carried forward as #${proposal(json, "7").number}`,
    });
    proposal(json, "7").cycle = "2029";
    // An admin's own words about a number are not the carried-forward clause, and a closed proposal is not behind on a phone either.
    const other = proposal(json, "4.2");
    Object.assign(other, { state: "closed", behind: { onto: "adopted", result: "rebased" } });
    other.stateHistory.push({
      event: "cycle-closed",
      by: "Admin",
      date: "2027-06-30",
      note: "Was carried forward as #7 once, then dropped",
    });
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.locator(".head")).toContainText("then dropped");
  await expect(page.locator(".head")).not.toContainText("the proposal it was carried forward as");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/#/birthday-party");
  await expect(page.locator("li.row", { hasText: "then dropped" })).not.toContainText("behind");
  await page.goto("/#/birthday-party/p/2");
  const head = page.locator(".head");
  await expect(head).toContainText("Failed; carried forward as #");
  await expect(head).toContainText("not what the convention did");
  await expect(head.getByRole("link", { name: "Open #7" })).toHaveAttribute("href", "#/birthday-party/p/7");
  await expect(head.locator(".chip", { hasText: "Out of date" })).toHaveCount(0);
});

test("a folded amendment reads as folded into its parent, not closed or adopted text", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, state: "closed", folded: true, behind: { onto: "1", result: "empty" } });
  });
  await page.goto("/#/birthday-party/p/1a");
  await expect(stageZone(page)).toContainText("Folded into #1");
  await expect(page.locator(".head .chip", { hasText: "Already in #1" })).toBeVisible();
});

test("the decision sheet lists amendments not folded in, and As amended with nothing folded asks first", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, status: "adopted", locked: true });
    Object.assign(proposal(json, "1b"), { parentId: "1", depth: 1 });
  });
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/1");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  await expect(dlg.getByRole("button", { name: "Fold #1b" })).toBeDisabled();
  const record = dlg.getByRole("button", { name: "Record decision" });
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("By consensus").click();
  await dlg.getByLabel("As amended").check();
  await expect(record).toBeDisabled();
  await dlg.getByRole("button", { name: "Keep As amended" }).click();
  await expect(record).toBeEnabled();
  await dlg.getByLabel("As amended").uncheck();
  await dlg.getByRole("button", { name: "Fold #1a" }).click();
  await page.getByRole("dialog", { name: "Fold #1a into #1?" }).getByRole("button", { name: "Fold into #1" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toBe("/api/proposal/2/fold");
  await expect(dlg.getByLabel("As amended")).toBeChecked();
});

test("filing says so on the new item's page", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).proposals.push({ ...proposal(json, "1"), id: "A", number: 99 });
  });
  await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await partZone(page).getByRole("button", { name: "Amend", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Amend #2" });
  const wording = editor.getByLabel("Your wording").first();
  await wording.fill(`${await wording.inputValue()} One more sentence.`);
  await editor.getByRole("button", { name: "Amend #2" }).click();
  await expect(page.locator(".toast", { hasText: "Filed as #A. The committee can see it." })).toBeVisible();
});

test("history is a timeline", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").statusHistory = [
      { status: "discussing", date: "not a date" },
      {
        status: "recommended",
        date: "2026-11-09",
        by: "Maya Chen",
        note: "After discussion.",
        tally: { yes: 5, no: 2, abstain: 1 },
        ballot: "B-7",
      },
    ];
  });
  await page.goto("/#/birthday-party/p/4.2");
  const items = aside(page).locator(".timeline > li");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Discussing");
  await expect(items.nth(0)).toContainText("not a date");
  for (const text of [
    "Recommended",
    "Recommended · 5 yes",
    "5 yes, 2 no, 1 abstain",
    "Maya Chen",
    "9 Nov 2026",
    "ballot B-7",
    "After discussion.",
  ]) {
    await expect(items.nth(1)).toContainText(text);
  }
});

test("a decision shows without objection, as amended and its roll call", async ({ page }) => {
  await patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.status = "recommended";
    p.statusHistory = [
      { id: "1", status: "recommended", date: "2026-11-09", by: "Maya Chen", withoutObjection: true },
      {
        id: "2",
        status: "recommended",
        date: "2026-11-10",
        by: "Maya Chen",
        tally: { yes: 1, no: 1, abstain: 0 },
        asAmended: true,
        roll: [
          { member: "Ada Reyes", vote: "yes" },
          { member: "Ben Ito", vote: "no" },
        ],
      },
    ];
  });
  await page.goto("/#/birthday-party/p/4.2");
  const items = aside(page).locator(".timeline > li");
  await expect(items.nth(0)).toContainText("without objection");
  await expect(items.nth(1)).toContainText("as amended");
  await items.nth(1).getByText("Roll call").click();
  await expect(items.nth(1)).toContainText("Ada Reyes: yes");
  await expect(items.nth(1)).toContainText("Ben Ito: no");
  await expect(page.locator(".head .chip").first()).toContainText("as amended");
});

const stageZone = (page: Page) => aside(page).getByRole("region", { name: "Stage and decision" });
const partZone = (page: Page) => aside(page).getByRole("region", { name: "Take part and read" });

test("the stage card reads the lock state", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").locked = true;
    const d = proposal(json, "1");
    d.locked = true;
    d.status = "recommended";
    d.statusHistory = [{ id: "1", status: "recommended", tally: { yes: 7, no: 2, abstain: 0 } }];
  });
  await page.goto("/#/birthday-party/p/2");
  await expect(stageZone(page)).toContainText("Open: the author may still revise");
  await page.goto("/#/birthday-party/p/4.2");
  await expect(stageZone(page)).toContainText(
    "Under consideration: the author cannot edit it; the chair can record agreed wording, or a member can propose an amendment",
  );
  await page.goto("/#/birthday-party/p/1");
  await expect(stageZone(page)).toContainText("Recommended 7 yes, 2 no, 0 abstain");
});

test("an open proposal follows the record without a wording change or comment access", async ({ page }) => {
  const json = await (await page.request.get("/data/snapshot.json")).json();
  const p = proposal(json, "2");
  await page.route("**/api/snapshot", (route) => route.fulfill({ json }));
  await page.goto("/#/birthday-party/p/2");
  await expect(stageZone(page)).toContainText("Open: the author may still revise");
  p.locked = true;
  json.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(stageZone(page)).toContainText("Under consideration");
  p.status = "recommended";
  p.statusHistory = [{ id: "20", status: "recommended", date: new Date().toLocaleDateString("en-CA") }];
  json.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(stageZone(page)).toContainText("Recommended");
  await page.goto("/#/birthday-party");
  await expect(page.getByText("Latest recorded")).toContainText("#2");
});

test("a member's open proposal follows the record through its one private poll, not a second one", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  const json = await (await page.request.get("/data/snapshot.json")).json();
  const p = proposal(json, "2");
  let snapshots = 0;
  await page.route("**/api/snapshot", (route) => {
    snapshots++;
    return route.fulfill({ json });
  });
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({
      json: {
        dataVersion: json.revision,
        idea: null,
        revision: 1,
        wordingFrom: 1,
        currentRevision: 1,
        lock: "draft",
        canEdit: false,
        canDismiss: false,
        canResolve: false,
        canSuggest: false,
        replies: [],
        suggestions: [],
      },
    }),
  );
  await page.goto("/#/birthday-party/p/2");
  await expect(stageZone(page)).toContainText("Open: the author may still revise");
  // The poll that says the instance moved is what brings the snapshot in; the snapshot alone is not polled beside it.
  const before = snapshots;
  p.locked = true;
  json.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(stageZone(page)).toContainText("Under consideration");
  expect(snapshots - before).toBeLessThanOrEqual(1);
});

test("lifecycle steps live only in Stage and decision, for a role that may record them", async ({ page }) => {
  await signIn(page); // a chair
  await page.goto("/#/birthday-party/p/4.2");
  await expect(anyButton(stageZone(page), "Mark under consideration")).toHaveCount(1);
  await expect(anyButton(stageZone(page), "Set status")).toHaveCount(1);
  await expect(partZone(page).getByRole("button", { name: "Mark under consideration", exact: true })).toHaveCount(0);
  await expect(partZone(page).getByRole("button", { name: "Set status", exact: true })).toHaveCount(0);
  await expect(partZone(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible();
});

test("a member sees no chair-only step in Stage and decision", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(anyButton(stageZone(page), "Mark under consideration")).toHaveCount(0);
  await expect(anyButton(stageZone(page), "Return to drafting")).toHaveCount(0);
  // A status that names no role is the chair's to record (SPEC §5), so a member is offered neither sheet.
  await expect(anyButton(stageZone(page), "Set status")).toHaveCount(0);
  await expect(anyButton(stageZone(page), "Record the committee's decision")).toHaveCount(0);
});

test("a member is offered Set status once a status names members", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).config.statuses.find((st) => st.id === "discussing")!.roles = ["member", "chair"];
  });
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  await stageZone(page).getByRole("button", { name: "Set status", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Set status" });
  await expect(sheet.locator("option")).toHaveText(["Discussing"]); // the one status that names members
  await expect(sheet).not.toContainText("Any member");
  await expect(anyButton(stageZone(page), "Record the committee's decision")).toHaveCount(0);
});

test("Read in context opens Combined with this proposal, or adds it to a selection", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.2");
  await expect(partZone(page).getByRole("link", { name: "Read in context" })).toHaveAttribute("href", "#/birthday-party/combine?sel=4.2");
  await page.goto("/#/birthday-party?sel=1");
  await page
    .getByRole("link", { name: /Waiting period for voting members/ })
    .first()
    .click();
  await expect(partZone(page).getByRole("link", { name: "Add to combination" })).toHaveAttribute("href", /combine\?sel=1(,|%2C)4\.2/);
});

test("the header shows when it was revised, its condition and its origin", async ({ page }) => {
  await patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.revisedAt = "2026-11-12T10:00:00Z";
    p.condition = "If the budget passes";
    p.origin = "2024 report, p. 3";
  });
  await page.goto("/#/birthday-party/p/4.2");
  const head = page.locator(".head");
  await expect(head).toContainText("Revised 12 Nov 2026");
  await expect(head).toContainText("condition: If the budget passes");
  await expect(head).toContainText("origin: 2024 report, p. 3");
});

test("Escape on a sheet opened from Other actions leaves focus on that button", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Set status");
  await expect(page.getByRole("dialog", { name: "Set status" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(aside(page).getByRole("button", { name: "Other actions", exact: true })).toBeFocused();
});

test("a held-over proposal says so and why at the top, and a phone folds the background lines away", async ({ page }) => {
  await patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.origin = "2024 report, p. 3";
    p.stateHistory = [{ event: "held-over", by: "Chris Chair", date: "2026-11-12", to: "2099-01-14", note: "Omar brings the numbers" }];
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/p/4.2");
  const head = page.locator(".head");
  await expect(head).toContainText("Held over to 14 Jan 2099: Omar brings the numbers");
  await expect(head.getByText("origin: 2024 report, p. 3")).toBeHidden();
  await head.getByText("About this proposal").click();
  await expect(head.getByText("origin: 2024 report, p. 3")).toBeVisible();
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(head.getByText("About this proposal")).toBeHidden();
  await expect(head.getByText("origin: 2024 report, p. 3")).toBeVisible();
});

test("an undecided open proposal names the next step while the convention is ahead, and nothing after it", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).config.convention = { name: "the 2099 convention", date: "2099-05-01" };
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByText("Next: the committee decides, then it can go to the 2099 convention on 1 May 2099.")).toBeVisible();
  await patch(page, (json) => {
    birthdayParty(json).config.convention = { name: "the 2001 convention", date: "2001-05-01" };
  });
  await page.goto("/#/birthday-party/p/4.1");
  await page.reload();
  await expect(page.locator(".head")).toBeVisible();
  await expect(page.getByText(/^Next:/)).toHaveCount(0);
});

const decisionButton = (page: Page) => stageZone(page).getByRole("button", { name: "Record the committee's decision", exact: true });
const decisionDialog = (page: Page) => page.getByRole("dialog", { name: "Record the committee's decision" });

test("the decision sheet shows the committee's guidance, or the Robert's Rules default labelled as such, and never judges", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await expect(dlg).toContainText("Committee recommendation: A majority of the votes cast");
  await expect(dlg).toContainText("(Robert's Rules default, if your bylaws adopt it)");
  await expect(dlg).toContainText("Committee quorum: A majority of the committee's members");
  await expect(dlg).toContainText(/quorum: A majority of the committee.s members\. .*\(Robert.s Rules default, if your bylaws adopt it\)/);
  await expect(dlg).not.toContainText(/passes|carried|quorum is met/i);
});

test("the decision sheet shows a configured rule with its basis", async ({ page }) => {
  await patch(page, (json) => {
    birthdayParty(json).config.committee_rules = {
      quorum: { label: "A majority of members", detail: "Of those on the roster", basis: "Bylaws Art. IV" },
    };
  });
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  await expect(decisionDialog(page)).toContainText("Committee quorum: A majority of members. Of those on the roster (Bylaws Art. IV)");
  await expect(decisionDialog(page)).toContainText("Committee recommendation: A majority of the votes cast");
});

test("a decision without objection sends no count", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByText("Without objection", { exact: true }).click();
  await expect(dlg.getByLabel(/^Yes\b/)).toHaveCount(0);
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toMatchObject({ event: "status", status: "recommended", withoutObjection: true, asAmended: false });
  expect(sent[0]!.body["tally"]).toBeUndefined();
});

test("a chair's roll call is counted from the roll and sent as the roll", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page);
  await mockRoster(page, [
    { id: 1, name: "Ada Reyes", role: "member" },
    { id: 2, name: "Ben Ito", role: "chair" },
    { id: 3, name: "Cy Lund", role: "alternate" },
  ]);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByText("Roll call", { exact: true }).click();
  await expect(dlg.getByLabel("Ada Reyes")).toBeVisible();
  await expect(dlg.getByLabel("Cy Lund")).toHaveCount(0);
  await dlg.getByLabel("Ada Reyes").selectOption("yes");
  await dlg.getByLabel("Ben Ito").selectOption("no");
  await expect(dlg).toContainText("Counted from the roll: 1 yes, 1 no, 0 abstain.");
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["roll"]).toEqual([
    { member: "Ada Reyes", vote: "yes" },
    { member: "Ben Ito", vote: "no" },
  ]);
  expect(sent[0]!.body["tally"]).toBeUndefined();
});

test("a member cannot choose a roll call, and sees no Undo this decision", async ({ page }) => {
  await patch(page, (json) => {
    for (const st of birthdayParty(json).config.statuses) st.roles = ["member", "chair"]; // a decision a member may record
    const d = proposal(json, "1");
    d.locked = true;
    d.status = "recommended";
    d.statusHistory = [{ id: "1", status: "recommended" }];
  });
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  await expect(decisionDialog(page).getByText("Roll call", { exact: true })).toHaveCount(0);
  await page.goto("/#/birthday-party/p/1");
  await expect(anyButton(stageZone(page), "Undo this decision")).toHaveCount(0);
});

test("As amended is ticked when an amendment was folded in, and can be cleared", async ({ page }) => {
  await patch(page, (json) => {
    const a = proposal(json, "1a");
    a.parentId = "1";
    a.folded = true;
  });
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/1");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  await expect(dlg.getByLabel("As amended")).toBeChecked();
  await dlg.getByLabel("As amended").uncheck();
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Without objection").click();
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["asAmended"]).toBe(false);
});

test("the chair reconsiders the standing decision with a note, and only then", async ({ page }) => {
  await patch(page, (json) => {
    const d = proposal(json, "1");
    d.locked = true;
    d.status = "recommended";
    d.statusHistory = [{ id: "41", status: "recommended", tally: { yes: 3, no: 1, abstain: 0 } }];
  });
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/1");
  await recordAction(page, "Undo this decision");
  const dlg = page.getByRole("dialog", { name: "Undo the decision on #1?" });
  await expect(dlg.getByRole("button", { name: "Undo this decision" })).toBeDisabled();
  await dlg.getByLabel("Note").fill("Motion to reconsider carried.");
  await dlg.getByRole("button", { name: "Undo this decision" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toEqual({
    set: "birthday-party",
    number: expect.any(Number),
    event: "status",
    reconsidersEventId: 41,
    note: "Motion to reconsider carried.",
    reopens: [],
    date: new Date().toLocaleDateString("en-CA"),
  });
});

test("reconsidering an amendment says it reopens the decided proposal above it too", async ({ page }) => {
  await patch(page, (json) => {
    const parent = proposal(json, "1");
    parent.locked = true;
    parent.status = "recommended";
    parent.statusHistory = [{ id: "41", status: "recommended", tally: { yes: 3, no: 1, abstain: 0 } }];
    parent.placementHistory = [
      {
        id: "50",
        decision: "41",
        question: "Move it to the if-time-permits list",
        placement: "reserve",
        carried: true,
        boundRev: 1,
        by: "Chair",
      },
    ];
    const amendment = proposal(json, "2");
    amendment.parentId = "1";
    amendment.depth = 1;
    amendment.locked = true;
    amendment.status = "adopted";
    amendment.statusHistory = [{ id: "40", status: "adopted", tally: { yes: 4, no: 0, abstain: 0 } }];
  });
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Undo this decision");
  await expect(page.getByRole("dialog", { name: "Undo the decision on #2?" })).toContainText("This also reopens the decision on #1");
  await expect(page.getByRole("dialog", { name: "Undo the decision on #2?" })).toContainText(
    "Reopening #1 drops its placement vote (to the if-time-permits list). Record what still applies again after the new decision.",
  );
  await page.goto("/#/birthday-party/p/1");
  await recordAction(page, "Undo this decision");
  await expect(page.getByRole("dialog", { name: "Undo the decision on #1?" })).not.toContainText("also reopens");
});

test("marking a new amendment under consideration below a decided proposal asks how the committee agreed, and sends it", async ({
  page,
}) => {
  await patch(page, (json) => {
    const parent = proposal(json, "1");
    parent.locked = true;
    parent.status = "recommended";
    parent.statusHistory = [{ id: "41", status: "recommended", tally: { yes: 3, no: 1, abstain: 0 } }];
    const amendment = proposal(json, "2");
    amendment.parentId = "1";
    amendment.depth = 1;
    amendment.locked = false;
    amendment.status = "pending";
    amendment.statusHistory = [];
  });
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Mark under consideration");
  const dlg = page.getByRole("dialog", { name: "Mark #2 under consideration?" });
  await expect(dlg).toContainText("This also reopens the decision on #1");
  await expect(dlg.getByRole("button", { name: "Mark under consideration", exact: true })).toBeDisabled();
  await dlg.getByLabel("Note").fill("Agreed to take it up.");
  await dlg.getByRole("button", { name: "Mark under consideration", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body).toEqual({
    set: "birthday-party",
    number: expect.any(Number),
    event: "consider",
    expectedRev: expect.any(Number),
    note: "Agreed to take it up.",
    reopens: [41],
    date: new Date().toLocaleDateString("en-CA"),
  });
});

test("a second roll call starts from the roll the screen shows, not from nothing", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page);
  await mockRoster(page, [{ id: 1, name: "Ada Reyes", role: "member" }]);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  let dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByText("Roll call", { exact: true }).click();
  await dlg.getByLabel("Ada Reyes").selectOption("yes");
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await decisionButton(page).click();
  dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended"); // a reopened sheet starts with no status chosen
  await dlg.getByText("Roll call", { exact: true }).click();
  await expect(dlg.getByLabel("Ada Reyes")).toHaveValue("absent");
  await expect(dlg).toContainText("Counted from the roll: 0 yes, 0 no, 0 abstain.");
  await expect(dlg.getByRole("alert")).toContainText("No votes are counted."); // everyone absent is not a vote
  await expect(dlg.getByRole("button", { name: "Record decision" })).toBeDisabled();
  await dlg.getByLabel("Ada Reyes").selectOption("abstain");
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["roll"]).toEqual([{ member: "Ada Reyes", vote: "abstain" }]);
});

test("a roster that cannot be read says so on every open, and clears when it can", async ({ page }) => {
  await signIn(page);
  await page.route(/\/api\/members\?/, (route) => route.fulfill({ status: 500, json: { error: "unavailable" } }));
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  await decisionDialog(page).getByText("Roll call", { exact: true }).click();
  await expect(decisionDialog(page).getByRole("alert")).toBeVisible();
  await decisionDialog(page).getByRole("button", { name: "Cancel" }).click();
  await decisionButton(page).click();
  await expect(decisionDialog(page).getByRole("alert")).toHaveCount(0);
});

test("Read in context keeps the whole selection when this proposal is already in it", async ({ page }) => {
  await page.goto("/#/birthday-party?sel=1,4.2");
  await page
    .getByRole("link", { name: /Waiting period for voting members/ })
    .first()
    .click();
  await expect(partZone(page).getByRole("link", { name: "Read in context" })).toHaveAttribute("href", /combine\?sel=1(,|%2C)4\.2/);
});

test("a refused decision's draft does not leak into Set status, or the reverse", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "stale-revision" } }]);
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  await decisionDialog(page).getByLabel("Status").selectOption("not-recommended");
  await decisionDialog(page).getByRole("group", { name: "How it was decided" }).getByText("Count").click();
  await decisionDialog(page)
    .getByLabel(/^Yes\b/)
    .fill("1");
  await decisionDialog(page).getByLabel(/^No\b/).fill("0");
  await decisionDialog(page).getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this");
  await recordAction(page, "Set status");
  const dlg = page.getByRole("dialog", { name: "Set status" });
  await expect(dlg.getByLabel("Status")).toHaveValue("discussing");
  await dlg.getByRole("button", { name: "Set status" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.body["status"]).toBe("discussing");
  expect(sent[1]!.body["expectedRev"]).toBeUndefined();
});

test("a count that is not a whole number is refused before it is sent, and says which field", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  const record = dlg.getByRole("button", { name: "Record decision" });
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
  await dlg.getByLabel(/^Yes\b/).fill("-1");
  await expect(dlg.getByLabel(/^Yes\b/)).toHaveAttribute("aria-invalid", "true");
  await expect(dlg.getByLabel(/^Yes\b/)).toHaveAccessibleDescription(/whole number/);
  await expect(record).toBeDisabled();
  await dlg.getByLabel(/^Yes\b/).fill("3");
  await expect(record).toBeDisabled(); // No is still missing
  await dlg.getByLabel(/^No\b/).fill("1");
  await expect(record).toBeEnabled();
});

test("a decision says how it was decided: a count needs yes and no, abstain is 0, or choose Without objection", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  const record = dlg.getByRole("button", { name: "Record decision" });
  await expect(record).toBeDisabled(); // no manner is preselected
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("By consensus").click();
  await expect(dlg.getByText("The committee agreed. No count or roll call is recorded.")).toBeVisible();
  await expect(record).toBeEnabled();
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
  await expect(dlg.getByText("A count needs yes and no, as whole numbers.")).toBeVisible();
  await expect(record).toBeDisabled(); // three empty boxes are not a decision
  await dlg.getByLabel(/^Yes\b/).fill("4");
  await expect(dlg.getByLabel(/^No\b/)).toHaveAttribute("aria-invalid", "true");
  await expect(dlg.getByLabel(/^No\b/)).toHaveAccessibleDescription("Enter a whole number.");
  await expect(record).toBeDisabled();
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Without objection").click();
  await expect(record).toBeEnabled();
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
  await dlg.getByLabel(/^No\b/).fill("0");
  await record.click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["tally"]).toEqual({ yes: 4, no: 0, abstain: 0 });
});

test("a count in which nobody voted is not a decision; only abstentions are", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  const record = dlg.getByRole("button", { name: "Record decision" });
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
  await dlg.getByLabel(/^Yes\b/).fill("0");
  await dlg.getByLabel(/^No\b/).fill("0");
  await expect(dlg.getByRole("alert")).toContainText("No votes are counted.");
  await expect(record).toBeDisabled();
  await dlg.getByLabel(/^Abstentions\b/).fill("3");
  await expect(dlg.getByRole("alert")).toHaveCount(0);
  await expect(record).toBeEnabled();
});

test("the decision sheet says what Date, Note, Ballot and As amended mean", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await expect(dlg.getByLabel("Date decided")).toHaveAttribute("type", "date");
  await expect(dlg.getByLabel(/^Note \(optional\)/)).toHaveAccessibleDescription(/who moved it, conditions, how it was discussed/);
  await expect(dlg.getByLabel(/^Ballot reference \(optional\)/)).toHaveAccessibleDescription(/email ballot's number/);
  await expect(dlg.getByLabel("As amended")).toHaveAccessibleDescription(/amendments folded in/);
});

test("a decided proposal with no standing entry offers no way to record another status", async ({ page }) => {
  await patch(page, (json) => {
    const d = proposal(json, "1");
    d.locked = true;
    d.status = "recommended";
    d.statusHistory = [];
  });
  await signIn(page);
  await page.goto("/#/birthday-party/p/1");
  for (const name of ["Set status", "Record the committee's decision", "Undo this decision"])
    await expect(stageZone(page).getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("a withdrawn proposal does not say its author may still revise it", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").state = "withdrawn";
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(stageZone(page)).toContainText("Withdrawn");
  await expect(stageZone(page)).not.toContainText("author may still revise");
});

test("discussion shows who, when, the quote and the body", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").comments = [
      { by: "Maya Chen", createdAt: "2026-11-09T14:02:00Z", quote: "signs in at the convention", body: "Thirty is workable for us." },
    ];
  });
  await page.clock.setFixedTime("2026-11-09T16:02:00Z");
  await page.goto("/#/birthday-party/p/4.2");
  const c = page.locator(".comment");
  await expect(c).toHaveCount(1);
  await expect(c).toContainText("Maya Chen");
  // Relative text on the page, the full date and time on hover (DESIGN §7).
  await expect(c.locator("time")).toHaveText("2 hours ago");
  await expect(c.locator("time")).toHaveAttribute("title", "9 Nov 2026, 14:02 UTC");
  await expect(c.locator("blockquote")).toContainText("signs in at the convention");
  await expect(c).toContainText("Thirty is workable for us.");
  await expect(page.getByText("No comments yet.")).toHaveCount(0);
});

test("withdrawn: says so and offers no Withdraw", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { state: "withdrawn" });
  });
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByText("Withdrawn.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw", exact: true })).toHaveCount(0);
  // The author may take it back.
  await expect(aside(page).getByRole("button", { name: "Restore", exact: true })).toBeVisible();
});

test("unknown proposal is an empty state", async ({ page }) => {
  await page.goto("/#/birthday-party/p/999");
  await expect(page.getByText("No such proposal.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to proposals" })).toHaveAttribute("href", "#/birthday-party");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("actions collapse into a bar with one gold button and a More menu", async ({ page }) => {
    await mockWrites(page);
    await signIn(page, { name: AUTHOR });
    await page.goto("/#/birthday-party/p/4.2");
    await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeHidden();
    await expect(page.locator(".btn.is-primary").filter({ visible: true })).toHaveCount(1);
    await page.getByRole("button", { name: "More actions" }).click();
    for (const name of ["Amend", "Edit", "Set status", "Withdraw"]) {
      await expect(page.getByRole("button", { name, exact: true }).filter({ visible: true })).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Comment", exact: true }).filter({ visible: true }).click();
    await expect(page.getByLabel("Add a comment")).toBeFocused();
  });
});

test("Post comment stays uncovered at 200% zoom", async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 400 });
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await page.locator(".action-bar").getByRole("button", { name: "Comment", exact: true }).click();
  await page.getByLabel("Add a comment").fill("Ready to post");
  const post = page.getByRole("button", { name: "Post comment" });
  await expect(post).toBeInViewport({ ratio: 1 });
  expect(
    await post.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.bottom - 2));
    }),
  ).toBe(true);
});

test.describe("tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 } });
  test("the More menu opens inside the viewport at 820", async ({ page }) => {
    await mockWrites(page);
    await signIn(page, { name: AUTHOR });
    await page.goto("/#/birthday-party/p/4.2");
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true })).toBeInViewport({ ratio: 1 });
  });
});

test("a 401 posting a comment signs the person out at once and keeps their words", async ({ page }) => {
  await mockWrites(page, [{ path: "/api/comment", status: 401, json: { error: "expired" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByLabel("Add a comment").fill("A retained comment");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("alert")).toContainText("signed out");
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
  // Signing in again (the session answers once more) brings the field back with what was typed.
  await page.getByRole("banner").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("A retained comment");
});

test("Edit is the author's alone: a chair who is not the author may withdraw but not rewrite", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: "Someone Else", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Edit", exact: true })).toHaveCount(0);
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeVisible();
});

test("an alternate may comment but not amend, edit, set a status or withdraw", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: "Alt Person", roles: { "birthday-party": "alternate" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  for (const name of ["Amend", "Edit", "Set status", "Withdraw"])
    await expect(aside(page).getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("a decision binds the revision on screen; an ordinary status carries none", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").revision = 3;
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  for (const [i, [status, bound]] of (
    [
      ["recommended", true],
      ["discussing", false],
    ] as const
  ).entries()) {
    const verb = bound ? "Record the committee's decision" : "Set status";
    await recordAction(page, verb);
    const dlg = page.getByRole("dialog", { name: verb });
    await dlg.getByLabel("Status").selectOption(status);
    if (bound) {
      await dlg.getByRole("group", { name: "How it was decided" }).getByText("Count").click();
      await dlg.getByLabel(/^Yes\b/).fill("1");
      await dlg.getByLabel(/^No\b/).fill("0");
    }
    await dlg.getByRole("button", { name: bound ? "Record decision" : "Set status" }).click();
    await expect.poll(() => sent.length).toBe(i + 1);
    expect("expectedRev" in sent[i]!.body, status).toBe(bound);
  }
  expect(sent.at(0)!.body["expectedRev"]).toBe(3);
  // Both sheets carry the date the person sees, today by default.
  for (const m of sent) expect(m.body["date"]).toBe(new Date().toLocaleDateString("en-CA"));
});

test("the Worker's refusal of a decision with no manner is said in words", async ({ page }) => {
  await mockWrites(page, [{ path: "/api/status", status: 400, json: { error: "manner-required" } }]);
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await decisionButton(page).click();
  const dlg = decisionDialog(page);
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByRole("group", { name: "How it was decided" }).getByText("Without objection").click();
  await dlg.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Say how it was decided: by consensus, a count of yes and no, a roll call, or without objection.",
  );
});

test("the Set status sheet marks a count that is not a whole number on its field, as the decision sheet does", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Set status");
  const dlg = page.getByRole("dialog", { name: "Set status" });
  await dlg.getByLabel(/^Yes\b/).fill("x");
  await expect(dlg.getByLabel(/^Yes\b/)).toHaveAttribute("aria-invalid", "true");
  await expect(dlg.getByRole("button", { name: "Set status" })).toBeDisabled();
  await dlg.getByLabel(/^Yes\b/).fill("");
  await expect(dlg.getByRole("button", { name: "Set status" })).toBeEnabled(); // a count is optional here
});

test("on a redacted instance every author is 'Committee member', so anyone who may propose is offered Edit and the Worker decides", async ({
  page,
}) => {
  await patch(page, (json) => {
    json.visibility = "redacted";
    proposal(json, "4.2").author = "Committee member";
  });
  await mockWrites(page);
  await signIn(page, { name: "Real Author", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeVisible();
});

test("an author who has since become an alternate is offered no Edit, Withdraw or Update", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: AUTHOR, roles: { "birthday-party": "alternate" } });
  await page.goto("/#/birthday-party/p/4.2");
  for (const name of ["Edit", "Withdraw", "Update to the current text"])
    await expect(aside(page).getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("a child behind only because its parent is behind is not offered Update; the parent comes first", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), { behind: { onto: "adopted", result: "rebased" } });
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, behind: { onto: "1", result: "rebased" } });
  });
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/1a");
  await expect(aside(page).getByRole("button", { name: "Update to the current text" })).toHaveCount(0);
  await page.goto("/#/birthday-party/p/1");
  await expect(aside(page).getByRole("button", { name: "Update to the current text" })).toBeVisible();
});

test("after a result that cannot be known every action is off until the record is checked", async ({ page }) => {
  await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert")).toContainText("could not be confirmed");
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeEnabled();
});

test("an uncertain action is written once: a failed check keeps it off until a read succeeds", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeVisible();
  await failSnapshot(page, 1);
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert").first()).toContainText("could not be confirmed");
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Couldn't read the record");
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeEnabled();
  expect(sent).toHaveLength(1);
});

test("a confirmed action whose refresh fails keeps actions off and offers only Retry refresh", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeVisible();
  await failSnapshot(page, 2);
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Saved, but the page could not refresh");
  await expect(page.getByText("Withdrawn.")).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Couldn't read the record");
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeEnabled();
  expect(sent).toHaveLength(1);
});

test("leaving the proposal and coming back never re-enables actions before the record is read", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("button", { name: "Check the record" })).toBeFocused();
  await page.goto("/#/birthday-party/p/1");
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeEnabled();
  expect(sent).toHaveLength(1);
});

test("an uncertain comment keeps its draft across navigation until the record is checked, and is posted once", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: "/api/comment", status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByLabel("Add a comment").fill("Maybe saved.");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("alert")).toContainText("could not be confirmed");
  await page.goto("/#/birthday-party/p/1");
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByLabel("Add a comment")).toHaveValue("Maybe saved.");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  await failSnapshot(page, 1);
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Couldn't read the record");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByRole("button", { name: "Post comment" })).toBeEnabled();
  await expect(page.getByLabel("Add a comment")).toHaveValue("Maybe saved.");
  expect(sent).toHaveLength(1);
});

test("a confirmed comment whose refresh fails is cleared, reported saved, and offers Retry refresh", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await page.getByLabel("Add a comment").fill("Saved comment.");
  await failSnapshot(page, 2);
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  await expect(page.getByRole("status").filter({ hasText: "comment was saved" })).toBeVisible();
  await page.getByLabel("Add a comment").fill("A new thought.");
  await expect(page.getByRole("button", { name: "Post comment" })).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Couldn't read the record");
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(page.getByRole("button", { name: "Retry refresh" })).toHaveCount(0);
  await expect(page.getByLabel("Add a comment")).toHaveValue("A new thought.");
  expect(sent).toHaveLength(1);
});

test("a chair's gold button is the decision while a proposal is under consideration, and Comment otherwise", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").locked = true;
  });
  await signIn(page);
  const gold = page.locator(".btn.is-primary").filter({ visible: true });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(gold).toHaveCount(1);
  await expect(gold).toHaveText("Record the committee's decision");
  await page.getByLabel("Add a comment").fill("A thought.");
  await expect(gold).toHaveText("Post comment");
  await page.getByLabel("Add a comment").fill("");
  await page.goto("/#/birthday-party/p/2");
  await expect(gold).toHaveText("Comment");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.locator(".action-bar .btn.is-primary")).toHaveText("Record the committee's decision");
});

test("one gold button per layer: Comment, then Post comment, then the dialog's submit", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const gold = page.locator(".btn.is-primary").filter({ visible: true });
  await expect(gold).toHaveCount(1);
  await expect(gold).toHaveText("Comment");
  await page.getByLabel("Add a comment").fill("A thought.");
  await expect(gold).toHaveCount(1);
  await expect(gold).toHaveText("Post comment");
  await page.getByLabel("Add a comment").fill("");
  await recordAction(page, "Set status");
  const dlg = page.getByRole("dialog", { name: "Set status" });
  await expect(dlg.locator(".btn.is-primary")).toHaveCount(1);
  await expect(gold).toHaveCount(1);
  // Nothing gold on the page layer behind it.
  const behind = () =>
    page.evaluate(
      () => [...document.querySelectorAll(".btn.is-primary")].filter((b) => !b.closest("dialog") && b.getClientRects().length > 0).length,
    );
  expect(await behind()).toBe(0);
  await dlg.getByRole("button", { name: "Cancel" }).click();
  expect(await behind()).toBe(1);
  // The editor sheet owns the gold while it is open.
  await aside(page).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Edit #4.2" })).toBeVisible();
  expect(await behind()).toBe(0);
});

// Exact wording (SPEC §5): the wording a decision bound, read from the snapshot alone.
const BOUND = "Bound wording sentence.";
const bound = (json: any, over: Record<string, unknown> = {}) => {
  const d = proposal(json, "1");
  d.locked = true;
  d.status = "recommended";
  d.edits = { bylaws: [[0, 1, ["Today's wording sentence."]]] };
  const sha = birthdayParty(json).documents[0].base.sha;
  d.statusHistory = [
    {
      id: "1",
      status: "recommended",
      date: "2026-11-10",
      boundRev: 1,
      tally: { yes: 3, no: 1, abstain: 0 },
      wording: {
        boundRev: 1,
        baseShas: { bylaws: sha },
        blanks: {},
        edits: { bylaws: { baseSha: sha, edits: [[0, 1, [BOUND]]] } },
        ...over,
      },
    },
  ];
};

test("a decided entry opens the wording it bound, not today's", async ({ page }) => {
  await patch(page, (json) => bound(json));
  await page.goto("/#/birthday-party/p/1");
  await aside(page)
    .getByRole("region", { name: "Stage and decision" })
    .getByRole("button", { name: /^View (wording decided|decided wording)/ })
    .click();
  const dlg = page.getByRole("dialog", { name: /^Wording decided/ });
  await expect(dlg).toContainText(BOUND);
  await expect(dlg).not.toContainText("Today's wording sentence.");
});

test("the history entry opens the same wording", async ({ page }) => {
  await patch(page, (json) => bound(json));
  await page.goto("/#/birthday-party/p/1");
  await aside(page)
    .locator(".timeline")
    .getByRole("button", { name: /^View (wording decided|decided wording)/ })
    .click();
  await expect(page.getByRole("dialog", { name: /^Wording decided/ })).toContainText(BOUND);
});

test("an open wording sheet follows a refreshed snapshot", async ({ page }) => {
  const json = await (await page.request.get("/data/snapshot.json")).json();
  const archivedSha = "1".repeat(64);
  bound(json, {
    baseShas: { bylaws: archivedSha },
    edits: { bylaws: { baseSha: archivedSha, edits: [[0, 1, [BOUND]]] } },
  });
  await page.route("**/api/snapshot", (route) => route.fulfill({ json }));
  await page.goto("/#/birthday-party/p/1");
  const opener = aside(page)
    .locator(".timeline")
    .getByRole("button", { name: /^View (wording decided|decided wording)/ });
  await opener.click();
  const dlg = page.getByRole("dialog", { name: /^Wording decided/ });
  await expect(dlg).toContainText("Exact wording unavailable");

  birthdayParty(json).baseTexts = { [archivedSha]: "Earlier wording.\n" };
  json.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(dlg).toContainText(BOUND);
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(opener).toBeFocused();
});

test("a decision with no binding says the wording was not recorded", async ({ page }) => {
  await patch(page, (json) => {
    bound(json);
    delete proposal(json, "1").statusHistory[0].boundRev;
    delete proposal(json, "1").statusHistory[0].wording;
  });
  await page.goto("/#/birthday-party/p/1");
  await expect(aside(page).getByText("Exact wording not recorded").first()).toBeVisible();
  await expect(aside(page).getByRole("button", { name: /^View (wording decided|decided wording)/ })).toHaveCount(0);
});

test("a binding that cannot be resolved shows no text", async ({ page }) => {
  await patch(page, (json) => bound(json, { edits: null }));
  await page.goto("/#/birthday-party/p/1");
  await aside(page)
    .locator(".timeline")
    .getByRole("button", { name: /^View (wording decided|decided wording)/ })
    .click();
  const dlg = page.getByRole("dialog", { name: /^Wording decided/ });
  await expect(dlg).toContainText("Exact wording unavailable");
  await expect(dlg).not.toContainText(BOUND);
  await expect(dlg).not.toContainText("Today's wording sentence.");
});

test("the bound blanks stay unfilled whatever the reader picked", async ({ page }) => {
  await patch(page, (json) => bound(json, { blanks: { amt: { label: "Amount", candidates: ["$5", "$10"] } } }));
  await page.goto("/#/birthday-party/p/1");
  await aside(page)
    .locator(".timeline")
    .getByRole("button", { name: /^View (wording decided|decided wording)/ })
    .click();
  await expect(page.getByRole("dialog", { name: /^Wording decided/ })).toContainText("Amount: $5, $10");
});

test("a proposal under consideration links the wording that was frozen", async ({ page }) => {
  await patch(page, (json) => {
    const d = proposal(json, "4.2");
    d.locked = true;
    const sha = birthdayParty(json).documents[0].base.sha;
    d.considerationHistory = [
      {
        action: "begin",
        boundRev: 1,
        by: "Chair",
        date: "2026-11-10",
        wording: { boundRev: 1, baseShas: { bylaws: sha }, blanks: {}, edits: { bylaws: { baseSha: sha, edits: [[0, 1, [BOUND]]] } } },
      },
    ];
  });
  await page.goto("/#/birthday-party/p/4.2");
  await aside(page).getByRole("button", { name: "View wording under consideration" }).click();
  await expect(page.getByRole("dialog", { name: "Wording under consideration" })).toContainText(BOUND);
});

test("a signed-out reader of a redacted instance can open the wording", async ({ page }) => {
  await patch(page, (json) => {
    json.visibility = "redacted";
    bound(json);
  });
  await page.goto("/#/birthday-party/p/1");
  await aside(page)
    .locator(".timeline")
    .getByRole("button", { name: /^View (wording decided|decided wording)/ })
    .click();
  await expect(page.getByRole("dialog", { name: /^Wording decided/ })).toContainText(BOUND);
});

test("a reconsideration is not a decision: it never says its wording was not recorded", async ({ page }) => {
  await patch(page, (json) => {
    const d = proposal(json, "1");
    d.statusHistory = [
      { id: "1", status: "recommended", date: "2026-11-10" },
      { id: "2", status: "recommended", date: "2026-11-11", reconsiders: "1", note: "Reopened." },
    ];
  });
  await page.goto("/#/birthday-party/p/1");
  await expect(aside(page).getByText("Exact wording not recorded")).toHaveCount(1);
});

test("a binding whose edits are all empty says there were no changes to the text", async ({ page }) => {
  await patch(page, (json) => {
    bound(json);
    const sha = birthdayParty(json).documents[0].base.sha;
    proposal(json, "1").statusHistory[0].wording.edits = { bylaws: { baseSha: sha, edits: [] } };
  });
  await page.goto("/#/birthday-party/p/1");
  await aside(page)
    .locator(".timeline")
    .getByRole("button", { name: /^View wording decided/ })
    .click();
  await expect(page.getByRole("dialog", { name: /^Wording decided/ })).toContainText("No changes to the text");
});

test("an instance admin without a set role can update one proposal", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { admin: true, roles: {} });
  await patch(page, (json) => {
    proposal(json, "2").behind = sent.length === 0 ? { onto: "adopted", result: "rebased" } : undefined;
  });
  await page.goto("/#/birthday-party/p/2");
  await expect(aside(page).getByRole("button", { name: "Comment", exact: true })).toHaveCount(0);
  await aside(page).getByRole("button", { name: "Update to the current text" }).click();
  await expect(page.getByText("Updated.", { exact: true })).toBeVisible();
  expect(sent.map(({ path, body }) => [path, body])).toEqual([["/api/proposal/5/rebase", { set: "birthday-party", expectedRev: 1 }]]);
});

// A proposal carried as passed first (SPEC §5): its wording cannot change, so the page offers no wording action, only re-filing it.
test("a passed-first proposal offers no Edit, Amend or Preview wording, and Re-file opens a new proposal from its wording", async ({
  page,
}) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await patch(page, (json) => {
    Object.assign(proposal(json, "2"), {
      status: "ratify",
      locked: true,
      passedFirst: "2025",
      origin: "Carried forward from #4 (D), 2025, passed-first 2025",
      statusHistory: [
        { id: "9001", status: "ratify", date: "2025-04-15", by: "Ruth Root", note: "Passed first at Spring Convention", boundRev: 1 },
      ],
    });
  });
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/p/2");
  await expect(page.getByText("Passed first in 2025: up for ratification as it stands")).toBeVisible();
  for (const name of ["Edit", "Amend", "Preview wording", "Record as agreed wording"])
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Re-file as a new first-passage proposal" }).click();
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await dialog.getByLabel("Title").fill("Re-filed wording");
  await dialog.getByLabel("Justification").fill("It needs another first passage.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect
    .poll(() => sent.find((x) => x.path === "/api/propose")?.body)
    .toMatchObject({ set: "birthday-party", refiledFrom: 5, title: "Re-filed wording" });
});
