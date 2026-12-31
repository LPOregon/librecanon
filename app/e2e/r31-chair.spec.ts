import { expect, test, type Page } from "@playwright/test";
import { mockWrites, patch, proposal, recordAction, signIn } from "./helpers";

// The chair puts the Depends on line of a decided proposal right (SPEC §5).
const CHAIR = { name: "Ruth Chair", roles: { "birthday-party": "chair" } };
const MEMBER = { name: "Sam Member", roles: { "birthday-party": "member" } };
const OLD = "Only if #3 passes";
const PATH = "/api/proposal/5/condition";
const decided = {
  status: "recommended",
  locked: true,
  condition: OLD,
  statusHistory: [{ id: "80", status: "recommended", date: "2026-12-01" }],
};

async function correcting(page: Page, answers: Parameters<typeof mockWrites>[1] = [], move: (p: any) => void = () => {}) {
  const sent = await mockWrites(page, answers);
  await signIn(page, CHAIR);
  let moved = false;
  await patch(page, (json) => {
    const p = proposal(json, "2");
    Object.assign(p, decided);
    if (moved) {
      json.revision += 1;
      move(p);
    }
  });
  await page.goto("/#/birthday-party/p/2");
  await recordAction(page, "Change the Depends on line");
  const form = page.getByRole("dialog", { name: "Change the Depends on line · #2" });
  const button = form.getByRole("button", { name: /^Change the Depends on line/ });
  return { sent, form, box: form.getByLabel("Depends on"), button, moveNext: () => void (moved = true) };
}

test("only the line is sent, and only once it differs @timing", async ({ page }) => {
  const { sent, form, box, button } = await correcting(page);
  await expect(box).toHaveValue(OLD);
  await expect(button).toBeDisabled();
  await box.fill("Can pass on its own");
  await button.click();
  await expect(form).toBeHidden();
  expect(sent.map((s) => [s.path, s.body])).toEqual([[PATH, { set: "birthday-party", expectedRev: 1, condition: "Can pass on its own" }]]);
  await expect(page.locator(".toast")).toHaveText("Depends on line changed.");
});

test("left empty, it takes the line away @timing", async ({ page }) => {
  const { sent, form, box, button } = await correcting(page);
  await box.fill("");
  await button.click();
  await expect(form).toBeHidden();
  expect(sent.map((s) => s.body["condition"])).toEqual([""]);
});

test("a change made in another tab is refused, shown, and pressed over on purpose @timing", async ({ page }) => {
  const stale = { path: PATH, status: 409, json: { error: "stale-revision" }, times: 1 };
  const { sent, form, box, button, moveNext } = await correcting(page, [stale], (p) =>
    Object.assign(p, { revision: 4, condition: "The other tab's line" }),
  );
  await box.fill("Can pass on its own");
  moveNext();
  await button.click();
  await expect(form.getByRole("alert")).toContainText("Nothing was saved");
  await expect(form).toContainText("It is now “The other tab's line”.");
  await expect(box).toHaveValue("Can pass on its own");
  await button.click();
  await expect.poll(() => sent.map((s) => s.body["expectedRev"])).toEqual([1, 4]);
});

test("a lost answer closes the form over the page's recovery and keeps the words @timing", async ({ page }) => {
  const { form, box, button } = await correcting(page);
  await page.route(`**${PATH}`, (route) => route.abort());
  await box.fill("Can pass on its own");
  await button.click();
  await expect(form).toBeHidden();
  await page.getByRole("button", { name: "Check the record" }).click();
  await recordAction(page, "Change the Depends on line");
  await expect(box).toHaveValue("Can pass on its own");
});

test("the chair is offered it once the proposal is decided, and nobody else is", async ({ page }) => {
  const offered = page.getByRole("button", { name: "Change the Depends on line", includeHidden: true });
  const as = async (who: typeof CHAIR, change: object) => {
    await page.unrouteAll();
    await signIn(page, who);
    await patch(page, (json) => Object.assign(proposal(json, "2"), change));
    await page.goto("/#/birthday-party");
    await page.goto("/#/birthday-party/p/2");
    await page.reload();
    await expect(page.locator(".proposal-title")).toBeVisible();
    await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
  };
  await as(CHAIR, decided);
  await expect(offered).not.toHaveCount(0);
  await as(CHAIR, { condition: OLD });
  await expect(offered).toHaveCount(0);
  await as(CHAIR, { condition: OLD, locked: true, status: "pending", statusHistory: [] });
  await expect(offered).toHaveCount(0);
  await as(MEMBER, decided);
  await expect(offered).toHaveCount(0);
});
