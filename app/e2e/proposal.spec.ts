import { expect, test, type Page } from "@playwright/test";
import { join, lpo, mockApi, patch, proposal } from "./helpers";

test("open one, see the redline", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  await expect(page.getByRole("heading", { level: 1, name: "Voting members seasoning requirement" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Changes" })).toBeVisible();
  await expect(page.locator(".doc .hunk").first()).toBeVisible();
  await expect(page.locator(".doc").getByRole("heading", { name: /^Article I – Name/ })).toHaveCount(0);
});

test("changed passage is one paragraph, struck before added", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  const para = page.locator(".doc .hunk p", { has: page.locator("del") }).first();
  await expect(para.locator("del", { hasText: "attendance" })).toHaveCount(1);
  await expect(para.locator("ins", { hasText: "forty-five" })).toHaveCount(1);
  // Where struck and added text meet, the struck text comes first.
  const meet = await para.evaluate((p) => {
    const next = (el: Element) => {
      let n = el.nextSibling;
      while (n && (n.nodeType === Node.COMMENT_NODE || (n.nodeType === Node.TEXT_NODE && !n.textContent))) n = n.nextSibling;
      return n instanceof HTMLElement ? n.tagName : "";
    };
    return {
      delThenIns: [...p.querySelectorAll("del")].filter((d) => next(d) === "INS").length,
      insThenDel: [...p.querySelectorAll("ins")].filter((i) => next(i) === "DEL").length,
    };
  });
  expect(meet.delThenIns).toBeGreaterThan(0);
  expect(meet.insThenDel).toBe(0);
});

test("hunk note carries id link and title", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  const note = page.locator(".doc .hunk > .note").first();
  await expect(note.getByRole("link", { name: "#4.2" })).toHaveAttribute("href", "#/lpo/p/4.2");
  await expect(note).toContainText("Voting members seasoning requirement");
});

test("blank is a slot; the picker lives in the note", async ({ page }) => {
  await page.goto("/#/lpo/p/4.1");
  const hunk = page.locator(".doc .hunk", { has: page.locator(".blank") }).first();
  await expect(hunk.locator(".blank.is-empty")).toContainText("X");
  await hunk.locator(".note select").selectOption("10");
  await expect(hunk.locator(".blank:not(.is-empty)")).toContainText("10");
});

const aside = (page: Page) => page.getByRole("complementary", { name: "Actions and history" });

test("header: back link, id beside the title, meta line", async ({ page }) => {
  await page.goto("/#/lpo/p/8");
  await expect(page.getByRole("link", { name: "← Proposals" })).toHaveAttribute("href", "#/lpo");
  await expect(page.getByRole("heading", { level: 1 })).not.toContainText("#8");
  await expect(page.getByRole("main").getByText("#8", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("main").getByText("Morey Straus")).toBeVisible();
  await expect(page.getByText("Proposer:")).toHaveCount(0);
});

test("relations: alternatives in the meta line and as rows", async ({ page }) => {
  await page.goto("/#/lpo/p/4.0");
  await expect(page.getByText(/alternative:/)).toBeVisible();
  const rows = page.locator("section", { has: page.getByRole("heading", { name: "Alternatives" }) }).locator("ul.rows > li");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link", { name: /Heightened non-Libertarian/ })).toHaveAttribute("href", "#/lpo/p/4.1");
});

test("amendments are rows on the parent; the amendment names its parent", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, status: "pending" });
  });
  await page.goto("/#/lpo/p/1");
  const rows = page.locator("section", { has: page.getByRole("heading", { name: "Amendments" }) }).locator("ul.rows > li");
  await expect(rows).toHaveCount(1);
  await expect(rows.getByRole("link")).toHaveAttribute("href", "#/lpo/p/1a");
  await expect(rows).toContainText("Pending");
  await page.goto("/#/lpo/p/1a");
  await expect(page.getByText(/amends/)).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "#1", exact: true })).toHaveAttribute("href", "#/lpo/p/1");
});

test("sections with nothing in them are absent", async ({ page }) => {
  await page.goto("/#/lpo/p/2");
  await expect(page.getByRole("heading", { name: "Amendments" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Alternatives" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Blanks" })).toHaveCount(0);
  await expect(page.getByText("No comments yet.")).toBeVisible();
  await expect(page.locator(".timeline")).toHaveCount(0);
});

test("not joined: no actions, one way in", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  for (const name of ["Comment", "Amend", "Edit", "Set status", "Withdraw", "Post comment"]) {
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(aside(page).getByRole("link", { name: "Join to take part" })).toHaveAttribute("href", "#/lpo/join");
  await expect(page.getByLabel("Add a comment")).toHaveCount(0);
});

test("joined actions: one gold button, Comment focuses the field", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  for (const name of ["Comment", "Amend", "Edit", "Set status", "Withdraw"]) {
    await expect(aside(page).getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(aside(page).getByRole("button", { name: /^Fold into/ })).toHaveCount(0);
  await expect(page.locator(".btn.is-primary").filter({ visible: true })).toHaveCount(1);
  await aside(page).getByRole("button", { name: "Comment", exact: true }).click();
  await expect(page.getByLabel("Add a comment")).toBeFocused();
});

test("Edit opens the editor on this proposal", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await aside(page).getByRole("button", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Edit #4.2" });
  await expect(editor.getByRole("button", { name: "Save title/body" })).toBeVisible();
  // The editor's own Comment button exists only when it knows the proposal's number.
  await expect(editor.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
});

test("posting a comment clears the field and says so", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  const post = page.getByRole("button", { name: "Post comment" });
  await expect(post).toBeDisabled();
  await page.getByLabel("Add a comment").fill("Thirty is workable.");
  await post.click();
  await expect(page.getByRole("status")).toContainText("Comment posted.");
  await expect(page.getByLabel("Add a comment")).toHaveValue("");
});

test("withdraw asks first", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await expect(dlg).toContainText("It stays in the record, marked withdrawn");
  await dlg.getByRole("button", { name: "Keep it" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status")).not.toContainText("Withdrawn.");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  await dlg.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status")).toContainText("Withdrawn.");
});

test("set status from the sheet", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await aside(page).getByRole("button", { name: "Set status", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Set status" });
  await expect(dlg).not.toHaveClass(/is-wide/);
  expect((await dlg.boundingBox())!.width).toBeLessThanOrEqual(640);
  await dlg.getByLabel("Status").selectOption("recommended");
  await dlg.getByLabel("Note").fill("After discussion.");
  await dlg.getByRole("button", { name: "Set status" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("status")).toContainText("Status recorded.");
});

test("a failed write shows an alert after its dialog closes", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.route("https://api.github.com/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.fulfill({ status: 500, json: { message: "boom" } }),
  );
  await page.goto("/#/lpo/p/4.2");
  await aside(page).getByRole("button", { name: "Withdraw", exact: true }).click();
  const dlg = page.getByRole("dialog", { name: "Withdraw #4.2?" });
  await dlg.getByRole("button", { name: "Withdraw #4.2" }).click();
  await expect(dlg).toBeHidden();
  await expect(page.getByRole("alert")).toBeVisible();
});

test("fold appears for a foldable amendment", async ({ page }) => {
  await patch(page, (json) => {
    lpo(json).config.statuses.find((s: { id: string }) => s.id === "adopted").enables_fold = true;
    Object.assign(proposal(json, "1a"), { parentId: "1", depth: 1, status: "adopted" });
  });
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/1a");
  await expect(aside(page).getByRole("button", { name: "Fold into #1" })).toBeVisible();
});

test("history is a timeline", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").statusHistory = [
      { status: "discussing", date: "not a date" },
      { status: "recommended", date: "2026-11-09", by: { name: "Maya Chen", verified: true }, note: "After discussion.", tally: { yes: 5, no: 2, abstain: 1 }, ballot: "B-7" },
    ];
  });
  await page.goto("/#/lpo/p/4.2");
  const items = aside(page).locator(".timeline > li");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText("Discussing");
  await expect(items.nth(0)).toContainText("not a date");
  for (const text of ["Recommended", "Recommended · 5 yes", "5 yes, 2 no, 1 abstaining", "Maya Chen", "9 Nov 2026", "ballot B-7", "After discussion."]) {
    await expect(items.nth(1)).toContainText(text);
  }
});

test("discussion shows who, when, the quote and the body", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").comments = [
      { by: { name: "Maya Chen", verified: true }, createdAt: "2026-11-09T14:02:00Z", quote: "registered in attendance", body: "Thirty is workable for us.", url: "https://example.invalid/c1" },
    ];
  });
  await page.goto("/#/lpo/p/4.2");
  const c = page.locator(".comment");
  await expect(c).toHaveCount(1);
  await expect(c).toContainText("Maya Chen");
  await expect(c.locator("time")).toHaveText("9 Nov 2026");
  await expect(c.locator("blockquote")).toContainText("registered in attendance");
  await expect(c).toContainText("Thirty is workable for us.");
  await expect(page.getByText("No comments yet.")).toHaveCount(0);
});

test("withdrawn: says so and offers no Withdraw", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { state: "closed", merged: false });
  });
  await mockApi(page);
  await join(page);
  await page.goto("/#/lpo/p/4.2");
  await expect(aside(page).getByText("Withdrawn (closed without merge).")).toBeVisible();
  await expect(page.getByRole("button", { name: "Withdraw", exact: true })).toHaveCount(0);
});

test("unknown proposal is an empty state", async ({ page }) => {
  await page.goto("/#/lpo/p/999");
  await expect(page.getByText("No such proposal.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to proposals" })).toHaveAttribute("href", "#/lpo");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("actions collapse into a bar with one gold button and a More menu", async ({ page }) => {
    await mockApi(page);
    await join(page);
    await page.goto("/#/lpo/p/4.2");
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

test.describe("tablet", () => {
  test.use({ viewport: { width: 820, height: 1180 } });
  test("the More menu opens inside the viewport at 820", async ({ page }) => {
    await mockApi(page);
    await join(page);
    await page.goto("/#/lpo/p/4.2");
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("button", { name: "Withdraw", exact: true }).filter({ visible: true })).toBeInViewport({ ratio: 1 });
  });
});


test("401 posting a comment immediately removes joined actions", async ({ page }) => {
  await mockApi(page);
  await join(page);
  await page.route("https://api.github.com/**/issues/**/comments", route => route.fulfill({ status: 401, json: {} }));
  await page.goto("/#/lpo/p/4.2");
  await page.getByLabel("Add a comment").fill("A retained comment");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect(page.getByRole("alert")).toContainText("401");
  await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend", exact: true })).toHaveCount(0);
});
