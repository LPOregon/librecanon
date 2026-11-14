import { expect, test } from "@playwright/test";

test("open one, see the redline", async ({ page }) => {
  await page.goto("/#/lpo/p/4.2");
  await expect(page.getByRole("heading", { name: /#4\.2/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Redline:/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Amend #4.2" }).first()).toBeVisible();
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
