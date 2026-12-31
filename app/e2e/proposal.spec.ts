import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { failSnapshot, birthdayParty, mockWrites, patch, proposal, recordAction, signIn, openMore, railAction } from "./helpers";

/** Who wrote the seeded proposals, so the person is their author and may edit them. */
const AUTHOR = "Wren Ashby";

/** A second undecided stage: the fixture has one, and Set status is offered only when there is another to choose. */
const addStage = (json: any) => birthdayParty(json).config.statuses.push({ id: "review", label: "In review", applies_to: ["proposal"] });

test("open one, see the proposed wording", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByRole("heading", { level: 1, name: "Waiting period for voting members" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wording", exact: true })).toBeVisible();
  await expect(page.getByText("Proposed wording", { exact: true })).toHaveCount(1);
  await expect(page.locator(".doc .hunk").first()).toContainText("forty-five days");
  await expect(page.locator(".doc .hunk").first()).toBeVisible();
  await expect(page.locator(".doc").getByRole("heading", { name: /^Article I – Name/ })).toHaveCount(0);
});

test("each conflicting proposal says what the other does here and links to it", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const line = set.documents[0].base.text.split("\n").findIndex((s: string) => s.startsWith("This body is called"));
    for (const p of set.proposals) p.edits = {};
    proposal(json, "2").edits = { bylaws: [[line, line + 1, ["This body is called the Second Party."]]] };
    proposal(json, "3").edits = { bylaws: [[line, line + 1, ["We call this body the Third Party."]]] };
  });
  for (const [mine, other] of [
    ["2", "3"],
    ["3", "2"],
  ]) {
    await page.goto(`/#/birthday-party/p/${mine}`);
    await expect(page.getByRole("link", { name: `Conflicts with #${other}` })).toHaveAttribute("href", `#/birthday-party/p/${other}`);
    await expect(page.locator(".head")).toContainText(`Conflicts with #${other}, which rewrites this paragraph.`);
  }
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
  await patch(page, (snapshot) =>
    Object.assign(proposal(snapshot, "1"), { wordingRevision: 3, revision: 3, revisedAt: "2026-11-18T18:00:00Z" }),
  );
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
  await expect(page.getByText(/^Pat Proposer · 18 Nov 2026/)).toBeVisible();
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
  await page.getByRole("link", { name: "Wording changed" }).click();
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
  await expect(para.locator("ins", { hasText: /^forty-five$/ })).toHaveCount(1);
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
  await expect(page.locator(".doc .hunk").first()).toBeVisible();
  await expect(note.getByRole("link", { name: "#4.2" })).toHaveCount(0);
  await expect(note).toHaveCount(0);
});

test("a sentence added above a paragraph the proposal also rewrites does not repeat that paragraph in its old words", async ({ page }) => {
  await page.goto("/#/birthday-party/p/5");
  await expect(page.getByText(/^Strikes: /)).toBeVisible();
  await expect(page.locator(".doc .insertion-context")).toHaveCount(0);
  // The competing version below has a .doc of its own.
  await expect(page.locator(".doc").first().locator("p", { hasText: "The nominee for a public office" })).toHaveCount(1);
});

test("blank is a slot; the picker stands at it", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.1");
  const hunk = page.locator(".doc .hunk", { has: page.locator(".blank") }).first();
  await expect(hunk.locator(".blank.is-empty")).toContainText(
    "Registered members needed to nominate a member not registered with the Party",
  );
  await hunk.locator(".blank-choice select").selectOption("10");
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
  await page.getByText("against the adopted text", { exact: true }).click();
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

test("a struck section is named as removed, not headed with the next section's new number", async ({ page }) => {
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    const from = lines.findIndex((l) => l.startsWith("### Sec. 6. Resignation"));
    const to = lines.findIndex((l) => l.startsWith("### Sec. 7. Termination"));
    proposal(json, "4.2").edits = { bylaws: [[from, to, []]] };
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByText("Passage removed: Sec. 6. Resignation from Membership.")).toBeVisible();
  await expect(page.getByText("Renumbered (was Sec. 7. Termination of Membership).")).toBeVisible();
  // The only section heading is the following one, under its own note.
  await expect(page.locator(".doc h3")).toHaveText(["Sec. 6. Termination of Membership"]);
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

test("competing versions are named in the meta line and shown under this one, wording and all", async ({ page }) => {
  await page.goto("/#/birthday-party/p/4.0");
  await expect(page.locator(".head .facts")).toContainText("Competing versions: #4.1");
  const section = page.locator("section", { has: page.getByRole("heading", { name: "Competing versions" }) });
  await expect(section.locator("ul.rows > li")).toHaveCount(1);
  await expect(section.getByRole("link", { name: /Require a minimum turnout to nominate/ })).toHaveAttribute(
    "href",
    "#/birthday-party/p/4.1",
  );
  await expect(section.locator(".doc")).toBeVisible();
  // Under this proposal's own wording, not after the discussion of it.
  const own = await page.locator("[data-doc-id]").first().boundingBox();
  expect((await section.boundingBox())!.y).toBeGreaterThan(own!.y);
  await expect(page.getByText(/Alternatives|alternative:/)).toHaveCount(0);
});

test("words selected in a competing version act on the document they are in", async ({ page }) => {
  await patch(page, (json) => {
    json.sets.find((s: { id: string }) => s.id === "lp-national").proposals.find((p: { id: string }) => p.id === "4").alternatives = ["8"];
  });
  await signIn(page, { roles: { "lp-national": "member" } });
  await page.goto("/#/lp-national/p/4");
  const section = page.locator("section", { has: page.getByRole("heading", { name: "Competing versions" }) });
  // #8 changes both documents and #4's page starts with the bylaws: these words are in the second.
  await section
    .locator(".line", { hasText: "candidates receiving" })
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: 200, clientY: 200 }));
    });
  const menu = page.locator(":popover-open");
  await menu.getByRole("button", { name: "More" }).click();
  // Someone else's wording is not this proposal's to suggest on.
  await expect(menu.getByRole("button", { name: /Suggest/ })).toHaveCount(0);
  await menu.getByRole("button", { name: "Amend #8" }).click();
  await expect(page.getByRole("dialog", { name: "Amend #8" }).locator("textarea").first()).toHaveValue(/candidates receiving/);
});

test("the chair ticks competing versions from proposals that change the same place", async ({ page }) => {
  await patch(page, (json) => {
    const set = birthdayParty(json);
    const lines: string[] = set.documents[0].base.text.split("\n");
    const near = lines.findIndex((s) => s.startsWith("This body is called"));
    const far = lines.findLastIndex((s) => s.trim() !== "");
    for (const p of set.proposals) p.edits = {};
    proposal(json, "4.0").edits = { bylaws: [[near, near + 1, ["One name."]]] };
    proposal(json, "4.1").edits = { bylaws: [[near, near + 1, ["Another name."]]] };
    proposal(json, "2").edits = { bylaws: [[far, far + 1, ["Something else."]]] };
  });
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/p/4.0");
  // In the sidebar itself, not under More.
  await page.getByRole("region", { name: "Take part and read" }).locator(".actions > button", { hasText: "Competing versions" }).click();
  const sheet = page.getByRole("dialog", { name: "Competing versions of #4.0" });
  await expect(sheet.getByRole("checkbox", { name: /^#4\.1 / })).toBeChecked();
  await expect(sheet.getByRole("checkbox", { name: /^#2 / })).toHaveCount(0);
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
  await expect(page.getByText("No comments yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Amendments" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Competing versions" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Blanks" })).toHaveCount(0);
  await expect(page.locator(".timeline")).toHaveCount(0);
});

test("not joined: no actions, one way in", async ({ page }) => {
  await patch(page, addStage);
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Sign in to take part" })).toBeVisible();
  for (const name of ["Comment", "Amend", "Edit", "Set status", "Withdraw", "Post comment"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByLabel("Add a comment")).toHaveCount(0);
  // Reading needs no list: the page's address is still there to copy.
  await aside(page).getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
});

test("signed in with no role, on a phone: the page's address is there to copy", async ({ page }) => {
  await signIn(page, { roles: {} });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/birthday-party/p/4.2");
  await page.locator(".tray").getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
});

test("joined actions: the chair's are all quiet, and Comment focuses the field", async ({ page }) => {
  await patch(page, addStage);
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  for (const name of ["Comment", "Amend", "Edit", "Withdraw", "Set status"]) {
    await expect(await railAction(page, name)).toBeVisible();
  }
  await expect(page.locator(".btn.is-primary").filter({ visible: true })).toHaveCount(0);
  await page.keyboard.press("Escape"); // the last action looked for left More open over the column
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
  const withdraw = async () => (await railAction(page, "Withdraw the declaration")).click();
  await expect(await railAction(page, "Withdraw the declaration")).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Edit", exact: true, includeHidden: true })).toHaveCount(0);
  let warning = "";
  page.once("dialog", (dialog) => {
    warning = dialog.message();
    return dialog.dismiss();
  });
  await withdraw();
  expect(warning).toMatch(/remove all signatures/i);
  expect(sent).toHaveLength(0);
  page.once("dialog", (dialog) => dialog.accept());
  await withdraw();
  // The write redraws the sidebar: look for Edit once the declaration is gone.
  await expect(aside(page).getByRole("button", { name: "Withdraw the declaration", exact: true, includeHidden: true })).toHaveCount(0);
  await expect(await railAction(page, "Edit")).toBeVisible();
  expect(sent.map((s) => s.body)).toEqual([{ set: "birthday-party", action: "undeclare" }]);
});

test("Edit opens the editor on this proposal", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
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
  await expect(page.getByText(/it stays readable\./)).toHaveCount(1);
  await page.getByLabel("Add a comment").fill("Thirty is workable.");
  await post.click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.path).toBe("/api/comment");
  expect(sent[0]!.body).toEqual({ set: "birthday-party", number: 9, body: "Thirty is workable.", expectedVisibility: expect.any(String) });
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
  // On the navigation: the bar, wherever it stands, is not under the toast.
  const [t, b] = [(await toast.boundingBox())!, (await bar.boundingBox())!];
  expect(Math.min(t.y + t.height, b.y + b.height) - Math.max(t.y, b.y)).toBeLessThanOrEqual(8);
});

test("focus stays in the page when a withdrawal takes More with it", async ({ page }) => {
  let withdrawn = false;
  await patch(page, (json) => {
    if (withdrawn) Object.assign(proposal(json, "4.2"), { state: "withdrawn" });
  });
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Withdraw");
  withdrawn = true;
  await page.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(aside(page).getByRole("button", { name: "Restore", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(false);
});

test("withdraw asks first", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Withdraw");
  const dlg = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await expect(dlg).toContainText("It stays in the record, marked withdrawn");
  await dlg.getByRole("button", { name: "Keep it" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Withdrawn." })).toHaveCount(0);
  await recordAction(page, "Withdraw");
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
  await expect(wording.getByText("Wording agreed · revision 1 → 2")).toBeVisible();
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
  const open = () => recordAction(page, "Set status");
  const dlg = page.getByRole("dialog", { name: "Set status" });
  const date = dlg.getByLabel(/^Date/);
  const fields = [/^Note \(optional\)/, /^Ballot reference \(optional\)/, /^Yes\b/, /^No\b/, /^Abstentions\b/] as const;
  const today = new Date().toLocaleDateString("en-CA");
  await patch(page, addStage);
  await page.reload();
  await open();
  const initial = await dlg.getByLabel("Status").inputValue();
  const empty = async () => {
    await expect(dlg.getByLabel("Status")).toHaveValue(initial);
    await expect(date).toHaveValue(today);
    for (const f of fields) await expect(dlg.getByLabel(f)).toHaveValue("");
  };
  const fill = async () => {
    await dlg.getByLabel("Status").selectOption("review");
    await date.fill("2026-01-02");
    for (const f of fields) await dlg.getByLabel(f).fill("1");
  };
  await fill();
  await date.fill("2099-01-01");
  await expect(date).toHaveAccessibleDescription(/Date must be between/);
  await expect(dlg.getByRole("button", { name: "Set status" })).toBeDisabled();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await open();
  await empty();
  await fill();
  await dlg.getByRole("button", { name: "Set status" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Status recorded." })).toContainText("Status recorded.");
  await open();
  await empty();
});

test("focus returns to Set status once the status is saved", async ({ page }) => {
  await patch(page, addStage);
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Set status");
  await page.getByRole("dialog", { name: "Set status" }).getByRole("button", { name: "Set status" }).click();
  // The button was disabled while the write ran, so focus comes back once it is done.
  await expect(aside(page).getByRole("button", { name: "More actions" })).toBeFocused();
});

test("a refused status keeps what was typed for the next open", async ({ page }) => {
  await patch(page, addStage);
  await mockWrites(page, [{ path: "/api/status", status: 409, json: { error: "stale-revision" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const dlg = page.getByRole("dialog", { name: "Set status" });
  await recordAction(page, "Set status");
  await dlg.getByLabel("Note").fill("Still here.");
  await dlg.getByRole("button", { name: "Set status" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this since you opened it");
  await expect(aside(page).getByRole("button", { name: "More actions" })).toBeFocused(); // a refused write hands focus back too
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
  await expect(page.getByRole("button", { name: "Awaiting decision 18" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Filter by status|^Review stage/ })).toHaveCount(0);

  await page.goto("/#/birthday-party/p/4.2");
  await (await railAction(page, "Set status")).press("Enter");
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
  const mark = step(page, "4.2").getByRole("button", { name: "Open the vote", exact: true });
  await mark.click();
  await expect(mark).toBeDisabled();
  // The attribute is not the guard: lift it and click again, as a fast double click could before the re-render.
  await mark.evaluate((b: HTMLButtonElement) => {
    b.disabled = false;
    b.click();
  });
  await expect(page.getByRole("alert")).toContainText("Wait for the last change to finish");
  release();
  await expect(page.getByRole("status").filter({ hasText: "The vote on #4.2 is open." })).toContainText(
    "frozen until you record the result",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test("a write whose result cannot be known says so and is not repeated", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Withdraw");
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
  await recordAction(page, "Withdraw");
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this since you opened it");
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
  await expect(page.locator(".head")).not.toContainText("Carried forward as");
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/#/birthday-party");
  await expect(page.locator("li.row", { hasText: "then dropped" })).not.toContainText("behind");
  await page.goto("/#/birthday-party/p/2");
  const head = page.locator(".head");
  await expect(head).toContainText("Closed with the 2027 cycle: Failed. Carried");
  await expect(head.getByRole("link", { name: "#7", exact: true })).toHaveAttribute("href", "#/birthday-party/p/7");
  await expect(head.locator(".chip", { hasText: /earlier text|No longer fits/ })).toHaveCount(0);
});

test("a folded amendment reads as folded into its parent, not closed or adopted text", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, state: "closed", folded: true, behind: { onto: "1", result: "empty" } });
  });
  await page.goto("/#/birthday-party/p/1a");
  await expect(stageZone(page)).toContainText("Folded into #1");
  await expect(page.locator(".head .chip", { hasText: "#1 already has this wording" })).toBeVisible();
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
    "B-7",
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
/** The chair's step, the one the Text's notes hold too (e2e/chair.spec.ts proves what it does). */
const step = (page: Page, id: string) => stageZone(page).locator(`[data-step="${id}"]`);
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
  await expect(stageZone(page)).toContainText("Open. Its author can still change it.");
  await page.goto("/#/birthday-party/p/4.2");
  await expect(stageZone(page)).toContainText(
    "Vote open: the author cannot edit it; the chair can record agreed wording, or a member can propose an amendment",
  );
  await page.goto("/#/birthday-party/p/1");
  await expect(stageZone(page)).toContainText("Recommended 7 yes, 2 no, 0 abstain");
});

test("an open proposal follows the record without a wording change or comment access", async ({ page }) => {
  const json = await (await page.request.get("/data/snapshot.json")).json();
  const p = proposal(json, "2");
  await page.route("**/api/snapshot", (route) => route.fulfill({ json }));
  await page.goto("/#/birthday-party/p/2");
  await expect(stageZone(page)).toContainText("Open. Its author can still change it.");
  p.locked = true;
  json.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(stageZone(page)).toContainText("Vote open");
  p.status = "recommended";
  p.statusHistory = [{ id: "20", status: "recommended", date: new Date().toLocaleDateString("en-CA") }];
  json.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(stageZone(page)).toContainText("Recommended");
  await page.goto("/#/birthday-party");
  await expect(page.locator("p.latest")).toContainText("#2");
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
  await expect(stageZone(page)).toContainText("Open. Its author can still change it.");
  // The poll that says the instance moved is what brings the snapshot in; the snapshot alone is not polled beside it.
  const before = snapshots;
  p.locked = true;
  json.revision++;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(stageZone(page)).toContainText("Vote open");
  expect(snapshots - before).toBeLessThanOrEqual(1);
});

test("the chair's step is in Stage and decision, and the rarer actions are under More", async ({ page }) => {
  await patch(page, addStage);
  await signIn(page); // a chair
  await page.goto("/#/birthday-party/p/4.2");
  await expect(step(page, "4.2").getByRole("button", { name: "Open the vote", exact: true })).toBeVisible();
  await expect(step(page, "4.2").getByRole("button", { name: "Hold over", exact: true })).toBeVisible();
  await expect(page.locator("[data-step]")).toHaveCount(1);
  await expect(stageZone(page).getByRole("button", { name: "Set status", exact: true, includeHidden: true })).toHaveCount(0);
  // Read in context, Comment, Amend, Competing versions and More: a chair's other actions do not stand in the sidebar.
  await expect(partZone(page).locator(".actions > .btn")).toHaveCount(5);
  await expect(partZone(page).getByRole("button", { name: "Amend", exact: true })).toHaveAttribute(
    "title",
    "File your own change to this proposal. The committee decides, not the author.",
  );
  await expect(partZone(page).getByRole("button", { name: "Set status", exact: true })).toBeHidden();
  await expect(await railAction(page, "Set status")).toBeVisible();
  await expect(page.locator("#proposal-more").getByRole("button", { name: "Record as agreed wording", exact: true })).toBeVisible();
});

test("a member sees no chair-only step in Stage and decision", async ({ page }) => {
  await patch(page, addStage);
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(partZone(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  // A status that names no role is the chair's to record (SPEC §5), so a member is offered neither the step nor the sheet.
  await expect(step(page, "4.2")).toHaveCount(0);
  await expect(stageZone(page).getByRole("button")).toHaveCount(0);
});

test("a member is offered Set status once a status names members and the proposal has another", async ({ page }) => {
  await mockWrites(page);
  let status = "review";
  await patch(page, (json) => {
    addStage(json);
    birthdayParty(json).config.statuses.find((st) => st.id === "discussing")!.roles = ["member", "chair"];
    proposal(json, "4.2").status = status;
  });
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Set status");
  const sheet = page.getByRole("dialog", { name: "Set status" });
  await expect(sheet.locator("option")).toHaveText(["Discussing"]); // the one status that names members
  await expect(sheet).not.toContainText("Any member");
  await expect(step(page, "4.2")).toHaveCount(0);
  // Once it has that status there is nothing for a member to choose: the button goes, and focus lands on More.
  status = "discussing";
  await sheet.getByRole("button", { name: "Set status", exact: true }).click();
  await expect(aside(page).getByRole("button", { name: "More actions" })).toBeFocused();
  await expect(partZone(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Set status", exact: true, includeHidden: true })).toHaveCount(0);
});

test("Set status is not offered when the current status is the only one to choose", async ({ page }) => {
  await signIn(page); // a chair
  await page.goto("/#/birthday-party/p/4.2");
  await expect(step(page, "4.2").getByRole("button", { name: "Open the vote", exact: true })).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Set status", exact: true, includeHidden: true })).toHaveCount(0);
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
  await expect(head).toContainText("Depends on: If the budget passes");
  await expect(head).toContainText("Origin: 2024 report, p. 3");
});

test("Escape on the Set status sheet leaves focus on its button", async ({ page }) => {
  await patch(page, addStage);
  await signIn(page);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Set status");
  await expect(page.getByRole("dialog", { name: "Set status" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(aside(page).getByRole("button", { name: "More actions" })).toBeFocused();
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
  await expect(head).toContainText("Held over until 14 Jan 2099: Omar brings the numbers");
  await expect(head.getByText("Origin: 2024 report, p. 3")).toBeHidden();
  await head.getByText("About this proposal").click();
  await expect(head.getByText("Origin: 2024 report, p. 3")).toBeVisible();
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(head.getByText("About this proposal")).toBeHidden();
  await expect(head.getByText("Origin: 2024 report, p. 3")).toBeVisible();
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

test("a member who may record a result is not offered to reopen or correct one", async ({ page }) => {
  await patch(page, (json) => {
    for (const st of birthdayParty(json).config.statuses) st.roles = ["member", "chair"];
    Object.assign(proposal(json, "4.2"), { locked: true });
    Object.assign(proposal(json, "1"), {
      locked: true,
      status: "recommended",
      statusHistory: [{ id: "1", status: "recommended", tally: { yes: 5, no: 2, abstain: 0 } }],
    });
  });
  await signIn(page, { roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(step(page, "4.2").getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
  await expect(step(page, "4.2").getByRole("button", { name: "Close the vote" })).toHaveCount(0);
  await page.goto("/#/birthday-party/p/1");
  await expect(page.locator(".timeline")).toContainText("5 yes, 2 no");
  await expect(step(page, "1")).toHaveCount(0);
});

test("the committee's own rule for a decision is shown beside the step; the default is not", async ({ page }) => {
  let own = false;
  await patch(page, (json) => {
    proposal(json, "4.2").locked = true;
    if (own) birthdayParty(json).config.committee_rules = { recommendation: { label: "Two thirds of those voting", basis: "Rule 4" } };
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(stageZone(page)).toContainText("Vote open");
  await expect(stageZone(page)).not.toContainText("A majority of the votes cast");
  own = true;
  await page.reload();
  await expect(stageZone(page)).toContainText("Two thirds of those voting (Rule 4).");
});

test("Read in context keeps the whole selection when this proposal is already in it", async ({ page }) => {
  await page.goto("/#/birthday-party?sel=1,4.2");
  await page
    .getByRole("link", { name: /Waiting period for voting members/ })
    .first()
    .click();
  await expect(partZone(page).getByRole("link", { name: "Read in context" })).toHaveAttribute("href", /combine\?sel=1(,|%2C)4\.2/);
});

test("a decided proposal with no standing entry offers no way to record another status", async ({ page }) => {
  await patch(page, (json) => {
    const d = proposal(json, "1");
    d.locked = true;
    d.status = "recommended";
    d.statusHistory = [];
    addStage(json);
  });
  await signIn(page);
  await page.goto("/#/birthday-party/p/1");
  await expect(partZone(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  await expect(step(page, "1")).toHaveCount(0);
  await expect(aside(page).getByRole("button", { name: "Set status", exact: true, includeHidden: true })).toHaveCount(0);
});

test("a withdrawn proposal does not say its author can still change it", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").state = "withdrawn";
  });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(stageZone(page)).toContainText("Withdrawn");
  await expect(stageZone(page)).not.toContainText("author can still change it");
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
  await expect(page.getByRole("button", { name: "Withdraw", exact: true, includeHidden: true })).toHaveCount(0);
  // The author may take it back.
  await expect(await railAction(page, "Restore")).toBeVisible();
});

test("unknown proposal is an empty state", async ({ page }) => {
  await page.goto("/#/birthday-party/p/999");
  await expect(page.getByText("No such proposal.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to proposals" })).toHaveAttribute("href", "#/birthday-party");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("actions collapse into a bar, quiet for the chair, with a More menu", async ({ page }) => {
    await patch(page, addStage);
    await mockWrites(page);
    await signIn(page, { name: AUTHOR });
    await page.goto("/#/birthday-party/p/4.2");
    await expect(page.locator(".action-bar").getByRole("button", { name: "Comment", exact: true })).toBeVisible();
    await expect(page.locator(".btn.is-primary").filter({ visible: true })).toHaveCount(0);
    await expect(aside(page).getByRole("button", { name: "Withdraw", exact: true })).toBeHidden();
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
  await expect(page.getByRole("banner").getByRole("button", { name: "Sign in to take part", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
  // Signing in again (the session answers once more) brings the field back with what was typed.
  await page.getByRole("banner").getByRole("button", { name: "Sign in to take part", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toHaveValue("A retained comment");
});

test("Edit is the author's alone: a chair who is not the author may withdraw but not rewrite", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: "Someone Else", roles: { "birthday-party": "chair" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(await railAction(page, "Withdraw")).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Edit", exact: true, includeHidden: true })).toHaveCount(0);
});

test("an alternate may comment but not amend, edit, set a status or withdraw", async ({ page }) => {
  await patch(page, addStage);
  await mockWrites(page);
  await signIn(page, { name: "Alt Person", roles: { "birthday-party": "alternate" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(aside(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  for (const name of ["Amend", "Edit", "Set status", "Withdraw"])
    await expect(aside(page).getByRole("button", { name, exact: true, includeHidden: true })).toHaveCount(0);
});

test("a decision binds the revision on screen; an ordinary status carries none", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { revision: 3, locked: true });
    addStage(json);
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await step(page, "4.2").getByRole("button", { name: "Recommended", exact: true }).click();
  await step(page, "4.2").getByRole("button", { name: "By consensus", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  await recordAction(page, "Set status");
  await page.getByRole("dialog", { name: "Set status" }).getByRole("button", { name: "Set status" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[0]!.body).toMatchObject({ status: "recommended", expectedRev: 3, consensus: true });
  expect(sent[1]!.body["status"]).toBe("discussing");
  expect("expectedRev" in sent[1]!.body).toBe(false);
  // Both carry the date the person sees, today by default.
  for (const m of sent) expect(m.body["date"]).toBe(new Date().toLocaleDateString("en-CA"));
});

test("the Set status sheet marks a count that is not a whole number on its field", async ({ page }) => {
  await patch(page, addStage);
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
  await expect(await railAction(page, "Edit")).toBeVisible();
  await expect(await railAction(page, "Withdraw")).toBeVisible();
});

test("an author who has since become an alternate is offered no Edit, Withdraw or Update", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: AUTHOR, roles: { "birthday-party": "alternate" } });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(page.getByLabel("Add a comment")).toBeVisible();
  for (const name of ["Edit", "Withdraw", "Update to the current text"])
    await expect(aside(page).getByRole("button", { name, exact: true, includeHidden: true })).toHaveCount(0);
});

test("a child behind only because its parent is behind is not offered Update; the parent comes first", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), { behind: { onto: "adopted", result: "rebased" } });
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, behind: { onto: "1", result: "rebased" } });
  });
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/1a");
  await expect(await railAction(page, "Withdraw")).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Update to the current text", exact: true, includeHidden: true })).toHaveCount(0);
  await page.goto("/#/birthday-party/p/1");
  await expect(await railAction(page, "Update to the current text")).toBeVisible();
});

test("an amendment under a withdrawn parent waits for no update and is offered none", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), { state: "withdrawn", behind: { onto: "adopted", result: "rebased" } });
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, behind: { onto: "1", result: "rebased" } });
  });
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/1a");
  await expect(await railAction(page, "Withdraw")).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Update to the current text", exact: true, includeHidden: true })).toHaveCount(0);
  await expect(page.getByText("#1 has changed since.")).toBeVisible();
  await expect(page.getByText(/is updated first|can update it/)).toHaveCount(0);
});

// The note promises an edit once a vote ends, so it is said only where that vote is all that keeps Edit away.
for (const [state, above, retypable, voting] of [
  ["a vote is open below it", {}, true, true],
  ["no vote is open below it", {}, true, false],
  ["a vote is open below it and it cannot be retyped", {}, false, true],
  ["a vote is open below it and its parent is behind too", { behind: { onto: "adopted", result: "rebased" } }, true, true],
  ["a vote is open below it and its parent is withdrawn", { state: "withdrawn" }, true, true],
] as const) {
  test(`an amendment in conflict, where ${state}`, async ({ page }) => {
    await patch(page, (json) => {
      const written = { bylaws: { base: birthdayParty(json).documents[0].base.text, edits: proposal(json, "1").edits.bylaws } };
      Object.assign(proposal(json, "1"), above);
      const behind = { onto: "1", result: "conflict", ...(retypable && { written }) };
      Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, behind });
      Object.assign(proposal(json, "4.2"), { parentId: "1a", depth: 2, locked: voting });
    });
    await signIn(page, { name: AUTHOR });
    await page.goto("/#/birthday-party/p/1a");
    await expect(page.locator(".chip", { hasText: "No longer fits" }).first()).toBeVisible();
    // The edit ("Update" here) is offered only with no vote open, everything else being ready; the note names the vote only where that is so.
    const ready = retypable && !("state" in above) && !("behind" in above);
    await expect(aside(page).getByRole("button", { name: "Update", exact: true, includeHidden: true })).toHaveCount(
      ready && !voting ? 1 : 0,
    );
    await expect(page.getByText("It can be edited once the vote on #4.2, an amendment to it, is decided or closed.")).toHaveCount(
      ready && voting ? 1 : 0,
    );
  });
}

test("after a result that cannot be known every action is off until the record is checked", async ({ page }) => {
  await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Withdraw");
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert")).toContainText("could not be confirmed");
  await expect(await railAction(page, "Withdraw")).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(await railAction(page, "Withdraw")).toBeEnabled();
});

test("an uncertain action is written once: a failed check keeps it off until a read succeeds", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(await railAction(page, "Withdraw")).toBeVisible();
  await failSnapshot(page, 1);
  await recordAction(page, "Withdraw");
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert").first()).toContainText("could not be confirmed");
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Couldn't read the record");
  await expect(await railAction(page, "Withdraw")).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(await railAction(page, "Withdraw")).toBeEnabled();
  expect(sent).toHaveLength(1);
});

test("a confirmed action whose refresh fails keeps actions off and offers only Retry refresh", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await expect(await railAction(page, "Withdraw")).toBeVisible();
  await failSnapshot(page, 2);
  await recordAction(page, "Withdraw");
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Saved, but the page could not refresh");
  await expect(page.getByText("Withdrawn.")).toBeVisible();
  await expect(await railAction(page, "Withdraw")).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(page.getByRole("alert").first()).toContainText("Couldn't read the record");
  await expect(await railAction(page, "Withdraw")).toBeDisabled();
  await page.getByRole("button", { name: "Retry refresh" }).click();
  await expect(await railAction(page, "Withdraw")).toBeEnabled();
  expect(sent).toHaveLength(1);
});

test("leaving the proposal and coming back never re-enables actions before the record is read", async ({ page }) => {
  const sent = await mockWrites(page, [{ path: /withdraw$/, status: 503, json: { error: "unavailable" } }]);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Withdraw");
  await page.getByRole("dialog", { name: "Withdraw #4.2?" }).getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("button", { name: "Check the record" })).toBeFocused();
  await page.goto("/#/birthday-party/p/1");
  await page.goto("/#/birthday-party/p/4.2");
  await expect(await railAction(page, "Withdraw")).toBeDisabled();
  await page.getByRole("button", { name: "Check the record" }).click();
  await expect(await railAction(page, "Withdraw")).toBeEnabled();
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

test("one gold button per layer: Post comment, then the dialog's submit", async ({ page }) => {
  await patch(page, addStage);
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const gold = page.locator(".btn.is-primary").filter({ visible: true });
  await expect(page.getByLabel("Add a comment")).toBeVisible();
  await expect(gold).toHaveCount(0); // the chair's decision has no expected outcome
  await page.getByLabel("Add a comment").fill("A thought.");
  await expect(gold).toHaveCount(1);
  await expect(gold).toHaveText("Post comment");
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
  expect(await behind()).toBe(1); // "Post comment" again
  // The editor sheet owns the gold while it is open.
  await recordAction(page, "Edit");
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

test("a decided entry in the history opens the wording it bound, not today's", async ({ page }) => {
  await patch(page, (json) => bound(json));
  await page.goto("/#/birthday-party/p/1");
  await aside(page)
    .locator(".timeline")
    .getByRole("button", { name: /^View (wording decided|decided wording)/ })
    .click();
  const dlg = page.getByRole("dialog", { name: /^Wording decided/ });
  await expect(dlg).toContainText(BOUND);
  await expect(dlg).not.toContainText("Today's wording sentence.");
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

test("a proposal whose vote is open links the wording that was frozen", async ({ page }) => {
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
  await aside(page).getByRole("button", { name: "View wording being voted on" }).click();
  await expect(page.getByRole("dialog", { name: "Wording being voted on" })).toContainText(BOUND);
});

for (const [since, wordingFrom, count] of [
  ["competing versions were related", 1, 1],
  ["an amendment was folded in", 2, 0],
] as const)
  test(`the wording a vote was opened on is ${count ? "still" : "no longer"} linked as the one voted on after ${since}`, async ({
    page,
  }) => {
    await patch(page, (json) => {
      const considerationHistory = [{ id: "90", action: "begin", boundRev: 1, by: "Chair", date: "2026-11-10" }];
      Object.assign(proposal(json, "4.2"), { locked: true, revision: 2, ...(wordingFrom < 2 && { wordingFrom }), considerationHistory });
    });
    const record = { dataVersion: 1, idea: null, revision: 2, wordingFrom, lock: "considering", canEdit: false, canDismiss: false, canResolve: false, canSuggest: false, proposer: "other", replies: [], suggestions: [] }; // prettier-ignore
    await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ json: record }));
    await signIn(page);
    await page.goto("/#/birthday-party/p/4.2");
    // The private record has been read once its section is there.
    await expect(page.getByRole("region", { name: "Suggested wording (committee only)" })).toBeVisible();
    await expect(aside(page).getByRole("button", { name: "View wording being voted on" })).toHaveCount(count);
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
  await expect(await railAction(page, "Update to the current text")).toBeVisible();
  await expect(aside(page).getByRole("button", { name: "Comment", exact: true })).toHaveCount(0);
  await recordAction(page, "Update to the current text");
  await expect(page.getByText("Updated.", { exact: true })).toBeVisible();
  expect(sent.map(({ path, body }) => [path, body])).toEqual([["/api/proposal/5/rebase", { set: "birthday-party", expectedRev: 1 }]]);
});

// A proposal carried as passed first (SPEC §5): its wording cannot change, so the page offers no wording action, only re-filing it.
test("a passed-first proposal offers no Edit, Amend or Try out a wording, and Re-file opens a new proposal from its wording", async ({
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
  for (const name of ["Edit", "Amend", "Try out a wording", "Record as agreed wording"])
    await expect(page.getByRole("button", { name, exact: true, includeHidden: true })).toHaveCount(0);
  await recordAction(page, "Re-file as a new first-passage proposal");
  const dialog = page.getByRole("dialog", { name: "Propose a change" });
  await dialog.getByLabel("Title").fill("Re-filed wording");
  await dialog.getByLabel("Why?").fill("It needs another first passage.");
  await dialog.getByRole("button", { name: "Propose", exact: true }).click();
  await expect
    .poll(() => sent.find((x) => x.path === "/api/propose")?.body)
    .toMatchObject({ set: "birthday-party", refiledFrom: 5, title: "Re-filed wording" });
});

test("proposed wording says which sentence is only struck (W7)", async ({ page }) => {
  await page.goto("/#/birthday-party/p/5");
  await expect(
    page.getByText("Strikes: “Failing that, a sustaining member who has a majority and the most votes is the nominee.”"),
  ).toBeVisible();
});

// DESIGN §8: below 64rem the aside's buttons are the bar, so the stage line stands right on it at the foot of the page.
test("the stage line sits on the action bar at the foot of a phone page", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 850 });
  await signIn(page, { name: AUTHOR, roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/4.2");
  const line = stageZone(page).locator(".stage");
  await expect(page.locator(".action-bar")).toContainText("Read in context");
  const gap = async () => {
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    const box = (await line.boundingBox())!;
    return (await page.locator(".action-bar").boundingBox())!.y - (box.y + box.height);
  };
  await expect.poll(gap).toBeLessThanOrEqual(16);
  expect(await gap()).toBeGreaterThanOrEqual(0);
});

for (const [who, parent, extra] of [
  ["someone else", { state: "withdrawn" }, {}],
  [AUTHOR, { state: "withdrawn" }, { behind: { onto: "adopted", result: "conflict" } }],
  [AUTHOR, { state: "open" }, {}],
] as const)
  test(`no filing again as a proposal: signed in as ${who}, parent ${parent.state}${"behind" in extra ? ", in conflict" : ""}`, async ({
    page,
  }) => {
    await patch(page, (json) => {
      Object.assign(proposal(json, "4.2"), { cycle: "2027" }, parent);
      Object.assign(
        proposal(json, "4.4"),
        { state: "withdrawn", cycle: "2027", parentId: "4.2", author: AUTHOR, status: "pending" },
        extra,
      );
    });
    await signIn(page, { name: who });
    await page.goto("/#/birthday-party/p/4.4");
    await expect(page.locator(".avatar")).toBeVisible(); // signed in, so the author's actions are decided
    await expect(stageZone(page).locator(".stage")).toBeVisible();
    const more = page.getByRole("complementary", { name: "Actions and history" }).getByRole("button", { name: "More actions" });
    if (await more.isVisible()) await more.click();
    await expect(page.getByRole("button", { name: "File as a new proposal" })).toHaveCount(0);
  });

test("an amendment withdrawn with its parent is filed again as a proposal, its own wording typed in (C4)", async ({ page }) => {
  await patch(page, (json) => {
    for (const id of ["4.2", "4.4"]) Object.assign(proposal(json, id), { state: "withdrawn", cycle: "2027" });
    Object.assign(proposal(json, "4.4"), { parentId: "4.2", author: AUTHOR, status: "pending" });
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.4");
  await recordAction(page, "File as a new proposal");
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await expect(editor.getByLabel("Your wording").first()).toHaveValue(/by email at least thirty days/);
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toBe("/api/propose");
  expect(sent[0]!.body).toMatchObject({ title: "Electronic convention notice" });
  expect(sent[0]!.body).not.toHaveProperty("parent");
  expect(sent[0]!.body).not.toHaveProperty("refiledFrom");
  expect(JSON.stringify(sent[0]!.body)).toContain("by email at least thirty days");
  expect(JSON.stringify(sent[0]!.body)).not.toContain("forty-five"); // the parent's other change stays behind
});

for (const state of ["open", "withdrawn"])
  test(`an amendment in conflict with its parent, ${state}: ${state === "open" ? "keeps its wording and offers Update" : "says Withdrawn, not that it no longer fits"}`, async ({
    page,
  }) => {
    await patch(page, (json) => {
      const base: string = birthdayParty(json).documents[0].base.text;
      const [start, end] = proposal(json, "1").edits.bylaws[0];
      // Written when #1 still read as the adopted text does; #1 has changed that line since.
      Object.assign(proposal(json, "1a"), {
        parentId: "1",
        depth: 1,
        state,
        edits: { bylaws: [] },
        behind: {
          onto: "1",
          result: "conflict",
          written: { bylaws: { base, edits: [[start, end, ["The amendment's own wording."]]] } },
        },
      });
    });
    await signIn(page, { name: AUTHOR });
    await page.goto("/#/birthday-party/p/1a");
    await expect(page.locator(".doc .hunk").first()).toContainText("The amendment's own wording.");
    if (state === "withdrawn") return expect(page.locator(".chip", { hasText: "No longer fits #1" })).toHaveCount(0);
    await expect(page.locator(".chip", { hasText: "No longer fits #1" })).toBeVisible();
    await recordAction(page, "Update");
    const editor = page.getByRole("dialog");
    await expect(editor.getByLabel("Your wording").first()).toHaveValue(/The amendment's own wording\./);
    await expect(editor.getByText("Choose a plank")).toHaveCount(0);
  });

test("an amendment in conflict with no wording to update it from is offered neither Update nor Edit", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), {
      parentId: "1",
      depth: 1,
      edits: { bylaws: [] },
      behind: { onto: "1", result: "conflict" },
    });
  });
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/1a");
  await expect(page.locator(".chip", { hasText: "No longer fits #1" })).toBeVisible();
  const rail = page.getByRole("complementary", { name: "Actions and history" });
  await expect(rail.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  const more = rail.getByRole("button", { name: "More actions" });
  if (await more.isVisible()) await more.click();
  for (const name of ["Update", "Edit"]) await expect(rail.getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("a proposal in conflict with the adopted text is offered nothing Save would refuse", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "1").behind = { onto: "adopted", result: "conflict" };
  });
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByText("No longer fits the adopted text")).toBeVisible();
  const rail = page.getByRole("complementary", { name: "Actions and history" });
  await expect(rail.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  const more = rail.getByRole("button", { name: "More actions" });
  if (await more.isVisible()) await more.click();
  for (const name of ["Update", "Edit", "Amend", "Record as agreed wording"])
    await expect(rail.getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("a sentence added with no blank line after a paragraph is drawn inside that paragraph", async ({ page }) => {
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    let end = lines.findIndex((s) => s.startsWith("This body is called"));
    while (lines[end]?.trim()) end++;
    proposal(json, "2").edits = { bylaws: [[end, end, ["An added sentence."]]] };
  });
  await page.goto("/#/birthday-party/p/2");
  const paragraph = page.locator(".doc .hunk p", { hasText: "An added sentence." });
  await expect(paragraph).toContainText("This body is called");
  await expect(page.locator(".doc p", { hasText: "This body is called" })).toHaveCount(1);
  await page.getByText("Redline", { exact: true }).click();
  await expect(paragraph.locator("ins")).toHaveText("An added sentence.");
  await expect(paragraph).toContainText("This body is called");
});

test("an amendment filed again under a title the app made is named for its own wording", async ({ page }) => {
  await patch(page, (json) => {
    for (const id of ["4.2", "4.4"]) Object.assign(proposal(json, id), { state: "withdrawn", cycle: "2027" });
    Object.assign(proposal(json, "4.4"), { parentId: "4.2", author: AUTHOR, status: "pending", title: "Amendment to #4.2" });
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.4");
  await recordAction(page, "File as a new proposal");
  const editor = page.getByRole("dialog", { name: "Propose a change" });
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect((sent[0]!.body as { title: string }).title).not.toMatch(/^Amendment to|^$/);
});

test("the facts line quotes a new section that has no number", async ({ page }) => {
  await patch(page, (json) => {
    const lines: string[] = birthdayParty(json).documents[0].base.text.split("\n");
    const at = lines.findIndex((l) => l.startsWith("## Article III")) + 1;
    proposal(json, "8").edits = { bylaws: [[at, at, ["", "### Late Payment", "A member may ask to pay late."]]] };
  });
  await page.goto("/#/birthday-party/p/8");
  await expect(page.locator(".head .facts")).toContainText("Art. III, new section “Late Payment”");
});

/** The first adopted paragraph of exactly three plain sentences: its first line, and the lines. */
const threeSentences = (text: string): [number, string[]] => {
  const lines = text.split("\n");
  const plain = (l: string | undefined) => !!l && /^[A-Z]/.test(l);
  const at = lines.findIndex((_, i) => !lines[i - 1]?.trim() && [0, 1, 2].every((k) => plain(lines[i + k])) && !lines[i + 3]?.trim());
  return [at, lines.slice(at, at + 3)];
};

test("Changes only shows a changed sentence inside its whole paragraph", async ({ page }) => {
  let lines: string[] = [];
  await patch(page, (json) => {
    const [at, found] = threeSentences(birthdayParty(json).documents[0].base.text);
    lines = found;
    proposal(json, "2").edits = { bylaws: [[at + 1, at + 2, [found[1]!.replace(/\.$/, " at noon.")]]] };
  });
  await page.goto("/#/birthday-party/p/2");
  await page.getByText("Redline", { exact: true }).click();
  const para = page.locator(".doc").first().locator("p", { hasText: lines[0]! });
  await expect(para).toHaveCount(1);
  await expect(para).toContainText(lines[2]!);
  await expect(para.locator("ins")).toHaveCount(1);
});

test("a paragraph with an added sentence and a new paragraph after it is drawn once", async ({ page }) => {
  let lines: string[] = [];
  await patch(page, (json) => {
    const [at, found] = threeSentences(birthdayParty(json).documents[0].base.text);
    lines = found;
    proposal(json, "2").edits = {
      bylaws: [
        [at + 1, at + 1, ["An added sentence."]],
        [at + 3, at + 3, ["", "A new paragraph."]],
      ],
    };
  });
  await page.goto("/#/birthday-party/p/2");
  const doc = page.locator(".doc").first();
  await expect(doc.getByText("A new paragraph.")).toBeVisible();
  await expect(doc.locator("p", { hasText: lines[0]! })).toHaveCount(1);
});

for (const width of [1280, 390])
  test(`the blank's picker stays inside the document column at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/#/birthday-party/p/4.1");
    const picker = page.locator(".doc .hunk .blank-choice select").first();
    await expect(picker).toBeVisible();
    const [box, doc] = [(await picker.boundingBox())!, (await page.locator(".doc").first().boundingBox())!];
    expect(box.x).toBeGreaterThanOrEqual(doc.x);
    expect(box.x + box.width).toBeLessThanOrEqual(doc.x + doc.width + 1);
  });

/** A signed-in member on #1, which has one comment this browser has not seen. */
async function openWithUnreadComment(page: Page) {
  const key = `librecanon:activity:${createHash("sha256").update("e2e@example.org").digest("hex")}:birthday-party:1`;
  await signIn(page, { roles: { "birthday-party": "member" } });
  await patch(page, (json) => {
    proposal(json, "1").comments = [{ id: 501, by: "Maya Chen", createdAt: "2026-11-09T14:02:00Z", body: "Thirty is workable for us." }];
  });
  // Seeded from another screen, once: an init script would seed again on the page sign-out goes to.
  await page.goto("/#/");
  await page.evaluate((key) => localStorage.setItem(key, JSON.stringify({ comments: [] })), key);
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByText("Thirty is workable for us.")).toBeVisible();
  const seen = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").comments, key);
  expect(await seen()).toEqual([]);
  return seen;
}

test("leaving a proposal page stores its comments as seen", async ({ page }) => {
  const seen = await openWithUnreadComment(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Proposals" }).click();
  await expect.poll(seen).toEqual([501]);
});

test("signing out on a proposal page does not store its unread comment again", async ({ page }) => {
  const seen = await openWithUnreadComment(page);
  await page.route("**/cdn-cgi/access/logout", (route) => route.fulfill({ contentType: "text/html", body: "<p>Signed out</p>" }));
  await page.getByRole("button", { name: /Open account menu/ }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByText("Signed out", { exact: true })).toBeVisible();
  expect(await seen()).toBeUndefined();
});

test("the author accepts an amendment's wording into their proposal", async ({ page }) => {
  let parents = "";
  await patch(page, (json) => {
    const p = proposal(json, "2");
    const [s, t] = p.edits.bylaws[0];
    parents = p.edits.bylaws[0][2].find((l: string) => l.trim());
    Object.assign(proposal(json, "4.4"), { parentId: "2", depth: 1, edits: { bylaws: [[s, t, ["The amendment's words."]]] } });
  });
  const sent = await mockWrites(page);
  await signIn(page, { name: "Wren Ashby", roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/2");
  const accept = page.getByRole("button", { name: "Accept into #2" });
  await expect(accept).toBeVisible();
  // A narrow row hides its marks, never its action.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(accept).toBeVisible();
  await accept.click();
  const dialog = page.getByRole("dialog", { name: "Accept #4.4 into #2" });
  await expect(dialog.getByLabel("Your wording").first()).toHaveValue(/The amendment's words\./);
  await dialog.getByRole("button", { name: "Accept #4.4" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.path).toMatch(/\/edit$/);
  expect(sent[0]!.body["changes"][0].text).toContain("The amendment's words.");
  expect(sent[0]!.body["changes"][0].text).not.toContain(parents);
});

/** #1 written on an adopted text whose line it changes has since been changed too: in conflict, its last wording kept (SPEC §5). */
const conflicted = (json: any, over: Record<string, unknown> = {}) => {
  const base: string = birthdayParty(json).documents[0].base.text;
  const [start, end] = proposal(json, "1").edits.bylaws[0];
  Object.assign(proposal(json, "1"), {
    edits: { bylaws: [] },
    behind: { onto: "adopted", result: "conflict", written: { bylaws: { base, edits: [[start, end, ["Its own last wording."]]] } } },
    ...over,
  });
};
const DECIDED = {
  status: "recommended",
  locked: true,
  statusHistory: [{ id: "9001", status: "recommended", date: "2026-11-10", by: "Ruth Root", boundRev: 1 }],
};

test("a recommended proposal behind the adopted text is updated from its first action, and keeps its decision", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page);
  await patch(page, (json) => {
    const behind = sent.length === 0;
    Object.assign(proposal(json, "1"), DECIDED, {
      revision: behind ? 1 : 2,
      wordingRevision: 1,
      ...(behind ? { behind: { onto: "adopted", result: "rebased" } } : { restatedAt: "2026-12-27T00:00:00Z" }),
    });
  });
  await page.goto("/#/birthday-party/p/1");
  const first = page.getByRole("region", { name: "Take part and read" }).locator(".actions > button").first();
  await expect(first).toHaveText("Update to the current text");
  await first.click();
  await expect
    .poll(() => sent.map((s) => [s.path, s.body]))
    .toEqual([["/api/proposal/1/rebase", { set: "birthday-party", expectedRev: 1 }]]);
  await expect(page.getByText(/^Restated on the adopted text.*The decision stays\.$/)).toBeVisible();
  await expect(page.locator(".head .facts")).toContainText("Recommended");
});

test("a proposal in conflict with the adopted text shows its last wording, and its author's Update opens on it", async ({ page }) => {
  await patch(page, (json) => conflicted(json));
  await signIn(page, { name: AUTHOR, roles: { "birthday-party": "member" } });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByText("No longer fits the adopted text")).toBeVisible();
  await expect(page.locator(".doc .hunk").first()).toContainText("Its own last wording.");
  await recordAction(page, "Update");
  await expect(page.getByRole("dialog").getByLabel("Your wording").first()).toHaveValue(/Its own last wording\./);
});

test("a decided proposal in conflict says the chair reopens it, and the chair is offered that", async ({ page }) => {
  await patch(page, (json) => conflicted(json, DECIDED));
  await signIn(page);
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByText(/It was decided on the earlier text\. Next: The chair chooses Reopen\./)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Reopen/ }).first()).toBeVisible();
  for (const name of ["Update", "Update to the current text", "Edit"])
    await expect(page.getByRole("button", { name, exact: true, includeHidden: true })).toHaveCount(0);
});

test("an amendment its parent already holds shows what it proposed, is not put to a vote, and does not hold its parent up", async ({
  page,
}) => {
  await patch(page, (json) => {
    const base: string = birthdayParty(json).documents[0].base.text;
    const own = proposal(json, "1").edits.bylaws;
    Object.assign(proposal(json, "1a"), {
      parentId: "1",
      depth: 1,
      edits: { bylaws: own },
      behind: { onto: "1", result: "empty", included: { bylaws: { base, edits: own } } },
    });
  });
  await signIn(page);
  await page.goto("/#/birthday-party/p/1a");
  await expect(page.getByText("#1 now has this wording. Nothing is left to decide.").first()).toBeVisible();
  await expect(page.locator(".doc .hunk").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^Open the vote/ })).toHaveCount(0);
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("button", { name: /^Open the vote/ }).first()).toBeVisible();
});

test("withdrawn amendments are listed last and counted apart in the heading", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, state: "withdrawn" });
  });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("heading", { name: "Amendments (0) · 1 withdrawn" })).toBeVisible();
});

test("competing versions ticked on a sheet that another chair's save has overtaken are refused, not written over it", async ({
  browser,
  baseURL,
}) => {
  // One record for both chairs, answering as the Worker does: a save on another revision than the current one is refused.
  const record = { revision: 1, dataVersion: 5, alternatives: ["4.1"] };
  const answers: number[] = [];
  let hold: Promise<void> | undefined; // while set, the record cannot be read again
  const chair = async (name: string) => {
    const page = await (await browser.newContext({ baseURL: baseURL! })).newPage();
    await signIn(page, { name, email: `${name.toLowerCase()}@example.org` });
    const json = await (await page.request.get("/data/snapshot.json")).json();
    await page.route("**/api/snapshot", async (route) => {
      await hold;
      json.revision = record.dataVersion;
      Object.assign(proposal(json, "4.0"), { revision: record.revision, alternatives: record.alternatives });
      return route.fulfill({ json });
    });
    // No private record: the page then follows the snapshot itself.
    await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ status: 404, json: { error: "not-found" } }));
    await page.route("**/api/proposal/7/alternatives", async (route) => {
      const { expectedRev, alternatives } = route.request().postDataJSON();
      const stale = expectedRev !== record.revision;
      if (!stale) Object.assign(record, { revision: record.revision + 1, dataVersion: record.dataVersion + 1, alternatives });
      answers.push(stale ? 409 : 201);
      await route.fulfill(
        stale
          ? { status: 409, json: { error: "stale-revision" } }
          : { status: 201, json: { id: "4.0", number: 7, revision: record.revision, dataVersion: record.dataVersion } },
      );
    });
    await page.goto("/#/birthday-party/p/4.0");
    await recordAction(page, "Competing versions");
    const sheet = page.getByRole("dialog", { name: "Competing versions of #4.0" });
    await expect(sheet).toBeVisible();
    return { page, sheet };
  };
  const first = await chair("Ada");
  await first.sheet.getByRole("checkbox", { name: /^#4\.1 / }).uncheck();
  await first.sheet.getByRole("checkbox", { name: /^#4\.3 / }).check();
  const second = await chair("Bea");
  await second.sheet.getByRole("checkbox", { name: /^#4\.2 / }).check();
  await second.sheet.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => answers).toEqual([201]);
  // Ada's page takes in Bea's save while Ada's sheet is still open with the old ticks.
  await first.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(first.page.locator(".head .facts")).toContainText("#4.2");
  let release = () => {};
  hold = new Promise((done) => (release = done));
  await first.sheet.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => answers).toEqual([201, 409]);
  // Until the record has been read again there is nothing to check the ticks against, so Save waits.
  await first.page.waitForTimeout(300);
  await expect(first.sheet.getByRole("button", { name: "Save" })).toBeDisabled();
  expect(answers).toEqual([201, 409]);
  release();
  // The sheet stays open with what Ada had ticked, says what is recorded now, and saves on a second, informed press.
  await expect(first.sheet.getByRole("alert")).toContainText("Your ticks are kept. Recorded now: #4.1, #4.2.");
  await expect(first.sheet.getByRole("checkbox", { name: /^#4\.1 / })).not.toBeChecked();
  await expect(first.sheet.getByRole("checkbox", { name: /^#4\.3 / })).toBeChecked();
  expect(record.alternatives).toEqual(["4.1", "4.2"]);
  await first.sheet.getByRole("button", { name: "Save" }).click();
  await expect(first.sheet).toBeHidden();
  expect(answers).toEqual([201, 409, 201]);
  expect(record.alternatives).toEqual(["4.3"]);
});

test("a withdrawal is refused when the proposal changed while its sheet was open, and the reason typed is kept", async ({ page }) => {
  const json = await (await page.request.get("/data/snapshot.json")).json();
  await signIn(page);
  await page.route("**/api/snapshot", (route) => route.fulfill({ json }));
  await page.route("**/api/passage-ideas?*", (route) => route.fulfill({ status: 404, json: { error: "not-found" } }));
  const sent = await mockWrites(page, [{ path: /withdraw$/, status: 409, json: { error: "stale-revision" }, times: 1 }]);
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Withdraw");
  const sheet = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await sheet.getByLabel("Why").fill("Asked by its author.");
  json.revision++;
  Object.assign(proposal(json, "4.2"), { revision: 2, title: "Changed meanwhile" });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator("main h1")).toHaveText("Changed meanwhile");
  await sheet.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(page.getByRole("alert")).toContainText("Someone changed this since you opened it");
  await recordAction(page, "Withdraw");
  await expect(sheet.getByLabel("Why")).toHaveValue("Asked by its author.");
  await sheet.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect.poll(() => sent.map((s) => s.body["expectedRev"])).toEqual([1, 2]);
});

test("Reports tells every reader what left the package with a proposal already adopted, in words true of each", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), DECIDED, { edits: { bylaws: [] }, behind: { onto: "adopted", result: "empty" } });
    Object.assign(proposal(json, "1a"), DECIDED, { parentId: "1", depth: 1, behind: { onto: "1", result: "rebased" } });
  });
  await page.goto("/#/birthday-party/reports");
  await expect(page.getByText(/^Left out, already in the adopted text: #1 /)).toBeVisible();
  await expect(page.getByText(/^Left out with the proposal each amends, .*#1a .*\(amends #1\)\.$/)).toBeVisible();
});

test("Post comment leaves focus in the comment field", async ({ page }) => {
  await mockWrites(page);
  await signIn(page, { name: AUTHOR });
  await page.goto("/#/birthday-party/p/4.2");
  const field = page.getByLabel("Add a comment");
  await field.fill("Ready to post");
  await page.getByRole("button", { name: "Post comment" }).press("Enter");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
});

for (const [status, said] of [
  ["discussing", "The proposal said"],
  ["recommended", "The committee recommended"],
] as const)
  test(`a closed proposal left ${status} shows its wording beside what the adopted text says now`, async ({ page }) => {
    await patch(page, (json) => {
      const set = birthdayParty(json);
      const lines = set.documents[0].base.text.split("\n");
      const at = lines.findIndex((l: string) => l.startsWith("This body is called"));
      const p = proposal(json, "2");
      p.status = status;
      p.edits = {};
      p.behind = {
        onto: "adopted",
        result: "conflict",
        written: {
          [set.documents[0].id]: {
            base: lines.with(at, "This body is called the Board.").join("\n"),
            edits: [[at, at + 1, ["This body is called the Council."]]],
          },
        },
      };
      p.state = "closed";
      p.stateHistory = [{ id: "900", event: "cycle-closed", by: "Admin", date: "2027-06-30", note: "Adopted with changes" }];
    });
    await page.goto("/#/birthday-party/p/2");
    const outcome = page.locator("section", { has: page.getByRole("heading", { name: "What became of it" }) }).last();
    await expect(outcome.getByRole("heading", { level: 3 })).toHaveText([said, "The adopted text says now"]);
    await expect(outcome).toContainText(/This body is called the Council\.\s*The adopted text says now\s*This body is called/);
  });

test("a carried proposal links the one it came from", async ({ page }) => {
  await patch(page, (json) => {
    const old = proposal(json, "2");
    old.state = "closed";
    old.stateHistory = [{ id: "900", event: "cycle-closed", by: "Admin", date: "2027-06-30", note: "Not reached" }];
    proposal(json, "7").origin =
      `Carried forward from #${old.number} (2), ${old.cycle}: Not reached. Held over with the reason “Waiting for counsel”`;
  });
  await page.goto("/#/birthday-party/p/7");
  await expect(page.locator(".head").getByRole("link", { name: "#2", exact: true })).toHaveAttribute("href", "#/birthday-party/p/2");
  await expect(page.locator(".head")).toContainText("Not reached. Held over with the reason “Waiting for counsel”.");
});

test("a withdrawal can name what replaces it", async ({ page }) => {
  await signIn(page);
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Withdraw");
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: /^Replaced by/ }).click();
  await page
    .getByRole("dialog", { name: /^Replaced by/ })
    .getByRole("button", { name: /^#3 / })
    .click();
  await sheet.getByRole("textbox").fill("Merged");
  await sheet.getByRole("button", { name: /^Withdraw/ }).click();
  await expect.poll(() => sent.map((s) => s.body)).toContainEqual(expect.objectContaining({ action: "withdraw", replacedBy: "3" }));
});

test("a dialog left open as the session ended sends nothing", async ({ page }) => {
  await signIn(page);
  const sent = await mockWrites(page);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Withdraw");
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox").fill("Merged");
  await page.route("**/api/session", (route) => route.fulfill({ status: 401, json: { error: "signed-out" } }));
  const answered = page.waitForResponse("**/api/session");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await answered;
  await expect(page.getByRole("button", { name: /^Signed in as/, includeHidden: true })).toHaveCount(0);
  await sheet.getByRole("button", { name: /^Withdraw/ }).click();
  await expect(page.getByText("You are not signed in here. Sign in again to save.")).toBeVisible();
  expect(sent).toHaveLength(0);
});

test("a refused withdrawal keeps its reason and what replaces it", async ({ page }) => {
  await signIn(page);
  const sent = await mockWrites(page, [{ path: /^\/api\/proposal\//, status: 409, json: { error: "busy" }, times: 1 }]);
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Withdraw");
  const sheet = page.getByRole("dialog");
  const replaced = sheet.getByRole("button", { name: /^Replaced by/ });
  await replaced.click();
  await page
    .getByRole("dialog", { name: /^Replaced by/ })
    .getByRole("button", { name: /^#3 / })
    .click();
  await sheet.getByRole("textbox").fill("Merged");
  await sheet.getByRole("button", { name: /^Withdraw/ }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(sheet).toHaveCount(0);
  await recordAction(page, "Withdraw");
  await expect(replaced).toContainText("#3");
  await expect(sheet.getByRole("textbox")).toHaveValue("Merged");
});

test("a committee list that arrives late does not replace the one the Assign sheet has read since", async ({ page }) => {
  await signIn(page, { roles: { "birthday-party": "chair" } });
  await page.route("**/api/passage-ideas?*", (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.has("doc")
        ? { dataVersion: 1, ideas: [] }
        : {
            dataVersion: 1,
            idea: null,
            revision: 1,
            wordingFrom: 1,
            lock: "draft",
            proposer: null,
            canEdit: true,
            canDismiss: true,
            canFile: false,
            canResolve: false,
            canSuggest: true,
            replies: [],
            suggestions: [],
          },
    }),
  );
  const waiting: Array<(name: string) => Promise<void>> = [];
  await page.route(/\/api\/members(\?|$)/, (route) => {
    waiting.push((name) => route.fulfill({ json: { people: [{ id: 1, name, role: "member", admin: false }] } }));
  });
  await page.goto("/#/birthday-party/p/2");
  const sheet = page.getByRole("dialog", { name: "Assign #2" });
  await recordAction(page, "Assign to…");
  await expect(sheet.getByText("Reading the committee’s list…")).toBeVisible();
  await expect.poll(() => waiting.length).toBe(1);
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await recordAction(page, "Assign to…");
  await expect.poll(() => waiting.length).toBe(2);
  await waiting[1]!("Bea New");
  await expect(sheet.getByText("Reading the committee’s list…")).toHaveCount(0);
  const late = page.waitForResponse(/\/api\/members/);
  await waiting[0]!("Ann Old");
  await (await late).finished();
  await sheet.getByRole("button", { name: /^New author/ }).click();
  const picker = page.getByRole("dialog", { name: "New author" });
  await expect(picker.getByRole("button", { name: "Bea New" })).toBeVisible();
  await expect(picker.getByRole("button", { name: "Ann Old" })).toHaveCount(0);
});

/** #4.2 with #4.3 as its amendment, and what `more` changes. */
const amended = async (page: Page, id: string, more: (json: any) => void) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.3"), { parentId: "4.2", depth: 1 });
    more(json);
  });
  await mockWrites(page);
  await signIn(page, { name: AUTHOR, roles: { "birthday-party": "chair" } });
  await page.goto(`/#/birthday-party/p/${id}`);
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  // What waits in More is not on the page until it is opened.
  const menu = aside(page).getByRole("button", { name: "More actions" });
  await expect(aside(page).getByRole("button", { name: "Comment", exact: true })).toBeVisible();
  if (await menu.isVisible()) await menu.click();
};
const offered = (page: Page, name: string) => page.getByRole("button", { name, exact: true, includeHidden: true });

test("an amendment under a withdrawn proposal is not offered Restore", async ({ page }) => {
  await amended(page, "4.3", (json) => {
    proposal(json, "4.2").state = "withdrawn";
    proposal(json, "4.3").state = "withdrawn";
  });
  await expect(offered(page, "Comment")).not.toHaveCount(0);
  await expect(offered(page, "Restore")).toHaveCount(0);
});

test("a proposal with a vote open on an amendment below is not offered Withdraw", async ({ page }) => {
  await amended(page, "4.2", (json) => (proposal(json, "4.3").locked = true));
  await expect(aside(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(offered(page, "Withdraw")).toHaveCount(0);
});

test("an amendment behind, under a withdrawn grandparent, is not offered Update", async ({ page }) => {
  await amended(page, "4.4", (json) => {
    proposal(json, "4.2").state = "withdrawn";
    Object.assign(proposal(json, "4.4"), { parentId: "4.3", depth: 2, behind: { onto: "4.3", result: "rebased" } });
  });
  await expect(offered(page, "Comment")).not.toHaveCount(0);
  await expect(offered(page, "Update to the current text")).toHaveCount(0);
});

/** #2 rewrites a sentence of Article IV, Section 7, which one provision cites, and `more` lines after it. */
const rewriteCited = (json: any, more = 0) => {
  const base = birthdayParty(json).documents[0].base;
  const lines = base.text.trimEnd().split("\n");
  const at = lines.findIndex((l: string) => l.startsWith("The charge shall be stated in writing"));
  base.text = [...lines, ...Array.from({ length: more }, (_, i) => `Rule ${i + 1} follows Article IV, Section 7.`), ""].join("\n");
  proposal(json, "2").edits = { bylaws: [[at, at + 1, ["The charge shall be stated in writing."]]] };
};

test("the page says who cites what it changes, and links each place to the text", async ({ page }) => {
  await patch(page, (json) => rewriteCited(json));
  await page.goto("/#/birthday-party/p/2");
  const cited = page.locator("details.cited");
  await cited.getByText("Cited in 1 other place", { exact: true }).click();
  await expect(cited.getByRole("listitem")).toContainText("Every disciplinary case under Article IV, Section 7;");
  await expect(cited.getByRole("button")).toHaveCount(0);
  await cited.getByRole("link", { name: "Art. IX §4" }).click();
  await expect(page).toHaveURL(/#\/birthday-party\/text.*[?&]line=\d+/);
  await expect(page.getByText("Every disciplinary case under Article IV, Section 7;")).toBeInViewport();
});

test("a long list of citing places shows twenty, then all", async ({ page }) => {
  await patch(page, (json) => rewriteCited(json, 24));
  await page.goto("/#/birthday-party/p/2");
  const cited = page.locator("details.cited");
  await cited.getByText("Cited in 25 other places", { exact: true }).click();
  await expect(cited.getByRole("listitem")).toHaveCount(20);
  await cited.getByRole("button", { name: "Show all 25" }).click();
  await expect(cited.getByRole("listitem")).toHaveCount(25);
  await expect(cited.getByRole("listitem").nth(20).getByRole("link")).toBeFocused();
  await expect(cited.getByRole("button")).toHaveCount(0);
});

for (const state of ["closed", "withdrawn"])
  test(`a ${state} proposal shows no citing places`, async ({ page }) => {
    await patch(page, (json) => {
      rewriteCited(json);
      proposal(json, "2").state = state;
    });
    await page.goto("/#/birthday-party/p/2");
    await expect(page.locator("#proposal-wording .doc").first()).toContainText("The charge shall be stated in writing.");
    await expect(page.locator("details.cited")).toHaveCount(0);
  });
