// What a proposal depends on (SPEC §5 `condition`, §9): typed in the editor, printed wherever the proposal is listed, never evaluated.
import { expect, test, type Page } from "@playwright/test";
import { chooseSection, mockWrites, patch, proposal, recordAction, signIn } from "./helpers";

// The author of #4.2.
const AUTHOR = { name: "Wren Ashby", roles: { "birthday-party": "member" } };
const LINE = "Only if #4.0 passes.";
// As it is drawn: after each proposal the line names, where that one stands.
const STOOD = "Only if #4.0 (still to decide) passes.";
const LONG = "x".repeat(200);

async function newProposal(page: Page) {
  await page.goto("/#/birthday-party");
  await page.getByRole("button", { name: "New proposal", exact: true }).first().click();
  const chooser = page.getByRole("dialog", { name: "New proposal" });
  await chooseSection(chooser, "Sec. 2. Debt");
  await chooser.getByRole("button", { name: "Change this section" }).click();
  return page.getByRole("dialog", { name: "Propose a change" });
}

const depends = (page: Page, line: string) =>
  patch(page, (json) => {
    const p = proposal(json, "4.2");
    p.condition = line;
    p.status = "recommended";
  });

test("the line shows with its link on every screen that lists the proposal, and on the one it names", async ({ page }) => {
  await depends(page, LINE);
  const said = `Depends on: ${STOOD}`;
  const linked = async (where: ReturnType<Page["locator"]>) => {
    await expect(where).toBeVisible();
    await expect(where.getByRole("link", { name: "#4.0", exact: true })).toHaveAttribute("href", "#/birthday-party/p/4.0");
  };

  await page.goto("/#/birthday-party");
  await linked(page.getByRole("listitem").getByText(said));
  await page.goto("/#/birthday-party/p/4.2");
  await linked(page.locator(".head").getByText(said));
  await page.goto("/#/birthday-party/combine?sel=4.2");
  await linked(page.getByRole("complementary", { name: "Selection" }).getByText(said));
  await page.goto("/#/birthday-party/reports");
  await linked(page.locator("#report").getByText(said));
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  await linked(page.locator("#notice").getByText(said));

  await page.goto("/#/birthday-party/p/4.0");
  const reverse = page.locator(".head").getByText(`Named in #4.2’s Depends on line: ${STOOD}`);
  await expect(reverse.getByRole("link", { name: "#4.2", exact: true })).toHaveAttribute("href", "#/birthday-party/p/4.2");
});

test("a new proposal is filed with the line, and it is kept over a reload", async ({ page }) => {
  const sent = await mockWrites(page);
  await signIn(page, AUTHOR);
  let editor = await newProposal(page);
  await editor.getByLabel("Your wording").first().fill("The party borrows nothing.");
  await editor.getByLabel("Depends on (optional)").fill(LINE);
  await page.reload();
  editor = await newProposal(page);
  await expect(editor.getByLabel("Depends on (optional)")).toHaveValue(LINE);
  await editor.getByLabel(/Why\?/).first().fill("Debts outlast committees.");
  await editor.getByRole("button", { name: "Propose", exact: true }).click();
  await expect.poll(() => sent.filter((s) => s.path === "/api/propose").length).toBe(1);
  expect(sent.find((s) => s.path === "/api/propose")!.body["condition"]).toBe(LINE);
});

/** The author's Edit sheet for #4.2. */
async function editOwn(page: Page) {
  await page.goto("/#/birthday-party/p/4.2");
  await recordAction(page, "Edit");
  return page.getByRole("dialog", { name: "Edit #4.2" });
}

test("an edit adds the line, and emptying it takes it off the proposal and the one it named", async ({ page }) => {
  // What the record holds: each save the mocked Worker takes is what the next read serves.
  let line: string | undefined;
  await patch(page, (json) => {
    json.revision += line === undefined ? 0 : line.length + 1;
    proposal(json, "4.2").condition = line || undefined;
  });
  const sent = await mockWrites(page);
  await signIn(page, AUTHOR);
  const save = async (value: string) => {
    const editor = await editOwn(page);
    await editor.getByLabel("Depends on (optional)").fill(value);
    const before = sent.length;
    await editor.getByRole("button", { name: "Save edit" }).click();
    await expect.poll(() => sent.length).toBe(before + 1);
    line = value;
    await page.reload();
    return sent[before]!.body;
  };
  const reverse = page.locator(".head").getByText(`Named in #4.2’s Depends on line: ${STOOD}`);

  expect((await save(LINE))["condition"]).toBe(LINE);
  await expect(page.locator(".head").getByText(`Depends on: ${STOOD}`)).toBeVisible();
  await page.goto("/#/birthday-party/p/4.0");
  await expect(reverse).toBeVisible();

  expect(await save("")).not.toHaveProperty("condition");
  await expect(page.locator(".head")).toBeVisible();
  await expect(page.locator(".depends")).toHaveCount(0);
  await page.goto("/#/birthday-party/p/4.0");
  await expect(page.locator(".head")).toBeVisible();
  await expect(reverse).toHaveCount(0);
});

test("an emptied line comes back emptied after a reload", async ({ page }) => {
  await depends(page, LINE);
  await mockWrites(page);
  await signIn(page, AUTHOR);
  let editor = await editOwn(page);
  await expect(editor.getByLabel("Depends on (optional)")).toHaveValue(LINE);
  await editor.getByLabel("Your wording").first().fill("Forty days, and no more.");
  await editor.getByLabel("Depends on (optional)").fill("");
  await page.reload();
  editor = await editOwn(page);
  await expect(editor.getByLabel("Your wording").first()).toHaveValue("Forty days, and no more.");
  await expect(editor.getByLabel("Depends on (optional)")).toHaveValue("");
});

test("an amendment has no field, and its edit carries a stored line over", async ({ page }) => {
  await patch(page, (json) => Object.assign(proposal(json, "4.2"), { parentId: "4.0", depth: 1, condition: LINE }));
  const sent = await mockWrites(page);
  await signIn(page, AUTHOR);
  const editor = await editOwn(page);
  await editor.getByLabel("Title").fill("A shorter wait");
  await expect(editor.getByLabel("Depends on (optional)")).toHaveCount(0);
  await editor.getByRole("button", { name: "Save edit" }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]!.body["condition"]).toBe(LINE);
});

/** Neither the page nor the printed line runs past the window. */
async function fits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const line = page.getByText(LONG).filter({ visible: true }).first();
  expect(await line.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
}

for (const width of [1280, 360]) {
  test(`200 characters without a space widen no screen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await depends(page, LONG);
    for (const route of ["", "/p/4.2", "/combine?sel=4.2", "/reports"]) {
      await page.goto(`/#/birthday-party${route}`);
      // On a phone Combined's selection is in a sheet. Its button slides off while the page scrolls to the change.
      if (width < 800 && route.startsWith("/combine")) await page.getByRole("button", { name: "Selection · 1" }).dispatchEvent("click");
      await expect(page.getByText(LONG).filter({ visible: true }).first()).toBeVisible();
      await fits(page);
    }
    await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
    await expect(page.locator("#notice").getByText(LONG)).toBeVisible();
    await fits(page);
  });
}
