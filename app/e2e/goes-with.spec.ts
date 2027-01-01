// What goes with what (SPEC §5 Goes with, §8 Combined): said wherever the proposal is listed, set from its page, never evaluated.
import { expect, test, type Page } from "@playwright/test";
import { mockWrites, patch, proposal, recordAction, signIn } from "./helpers";

const SET = "birthday-party";
const chair = { name: "Cleo Chair", roles: { [SET]: "chair" } };
/** Makes these one group, as a change recorded by event `event` left them. */
function tie(json: any, ids: string[], event = 900) {
  for (const id of ids) {
    const p = proposal(json, id);
    p.goesWith = ids.filter((x) => x !== id);
    p.stateHistory = [
      ...p.stateHistory,
      {
        id: String(event),
        event: "goes-with",
        by: "Cleo Chair",
        date: "2026-11-20",
        note: `Now with ${p.goesWith.map((x: string) => `#${x}`).join(" and ")}`,
      },
    ];
  }
}
const sheetOf = (page: Page) => page.getByRole("dialog", { name: "Goes with", exact: true });
const choose = async (page: Page, id: string, title: RegExp) => {
  await sheetOf(page)
    .getByRole("button", { name: new RegExp(`^#${id.replace(".", "\\.")} (also )?goes with`) })
    .click();
  await page
    .getByRole("dialog", { name: /^#\S+ (also )?goes with$/ })
    .getByRole("button", { name: title })
    .click();
};

test("the line stands at both ends, on every screen that lists the proposal", async ({ page }) => {
  await patch(page, (json) => {
    Object.assign(proposal(json, "4.2"), { status: "recommended", locked: true });
    tie(json, ["4.2", "4.3"]);
  });
  const linked = async (where: ReturnType<Page["locator"]>, id: string) => {
    await expect(where).toBeVisible();
    await expect(where.getByRole("link", { name: `#${id}`, exact: true })).toHaveAttribute("href", `#/${SET}/p/${id}`);
  };
  const said = "Goes with #4.3 (still to decide)";
  await page.goto(`/#/${SET}`);
  await linked(page.getByRole("listitem").getByText(said), "4.3");
  await linked(page.getByRole("listitem").getByText("Goes with #4.2 (recommended)"), "4.2");
  await page.goto(`/#/${SET}/p/4.2`);
  await linked(page.locator(".head").getByText(said), "4.3");
  await expect(page.getByText("Now with #4.3")).toBeVisible(); // the history says who and when
  await page.goto(`/#/${SET}/combine?sel=4.2`);
  await linked(page.getByRole("complementary", { name: "Selection" }).locator(".goes-with"), "4.3");
  await page.goto(`/#/${SET}/reports`);
  await linked(page.locator("#report").getByText(said), "4.3");
  await page.getByRole("group", { name: "Document" }).getByText("Notice", { exact: true }).click();
  await linked(page.locator("#notice").getByText(said), "4.3");
});

test("the Goes with filter lists each group under its numbers, and a row says more only where one is not listed", async ({ page }) => {
  await patch(page, (json) => {
    tie(json, ["4.2", "8"]);
    tie(json, ["4.3", "6", "9"], 901);
    proposal(json, "9").state = "withdrawn";
  });
  await page.goto(`/#/${SET}`);
  await page.getByRole("button", { name: "Goes with 4", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^#4\.2 and #8/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^#4\.3, #6 and #9/ })).toBeVisible();
  const ids = page.locator(".rows > li a.id");
  await expect(ids).toHaveText(["#4.2", "#8", "#4.3", "#6"]);
  // The heading has said it for the first pair; the withdrawn one is named, with where it stands, by those it goes with.
  await expect(page.locator(".rows .goes-with")).toHaveText([
    /#6 \(still to decide\) and #9 \(withdrawn\)/,
    /#4\.3 \(still to decide\) and #9 \(withdrawn\)/,
  ]);
});

test("with no group there is no such filter", async ({ page }) => {
  await page.goto(`/#/${SET}`);
  await expect(page.getByRole("button", { name: /^All \d+$/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Goes with/ })).toHaveCount(0);
});

test("Combined says what is named and not selected, and adds only what can be", async ({ page }) => {
  await patch(page, (json) => {
    proposal(json, "4.2").condition = "With #6 and #9.";
    Object.assign(proposal(json, "9"), { status: "not-recommended", locked: true });
    tie(json, ["6", "8"]);
  });
  await page.goto(`/#/${SET}/combine?sel=4.2`);
  const rail = page.getByRole("complementary", { name: "Selection" });
  const notice = rail.locator(".notice", { hasText: "not selected" });
  await expect(notice).toContainText("#4.2’s Depends on line names #6 (still to decide) and #9 (not recommended), which are not selected.");
  await expect(page.getByText("Combined cleanly")).toHaveCount(0);
  await notice.getByRole("button", { name: "Add it", exact: true }).click();
  // #6 brings its own group up, and #9 cannot be added.
  await expect(notice).toContainText("#4.2’s Depends on line names #9 (not recommended), which is not selected.");
  await expect(notice).toContainText("#6 goes with #8 (still to decide), which is not selected.");
  await notice.getByRole("button", { name: "Add it", exact: true }).click();
  await expect(notice).not.toContainText("#8");
  await expect(notice.getByRole("button")).toHaveCount(0);
  await expect(page).toHaveURL(/sel=4\.2,6,8|sel=4\.2%2C6%2C8/);
});

test("the chair joins two groups, and everybody who will go together is named first", async ({ page }) => {
  await patch(page, (json) => {
    tie(json, ["4.3", "6"], 912);
    tie(json, ["4.2", "7"], 905);
  });
  const sent = await mockWrites(page);
  await signIn(page, chair);
  await page.goto(`/#/${SET}/p/4.2`);
  await recordAction(page, "Goes with");
  const sheet = sheetOf(page);
  await expect(sheet.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect(sheet.getByText("#4.2 goes with #7 (still to decide).")).toBeVisible();
  await choose(page, "4.2", /^#8 /);
  await expect(sheet.getByText("#4.2, #7 and #8 will go together.")).toBeVisible();
  await choose(page, "4.2", /^#6 /);
  await expect(sheet.getByText("#4.2, #4.3, #6 and #7 will go together.")).toBeVisible();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  expect(sent.map((s) => [s.path, s.body])).toEqual([["/api/proposal/9/goes-with", { set: SET, add: "6", seen: 912 }]]);
});

test("an author ties their own to another's and takes it out; a member who wrote neither, or may not propose, is offered nothing", async ({
  page,
}) => {
  await patch(page, (json) => tie(json, ["4.3", "6"], 912));
  const sent = await mockWrites(page);
  await signIn(page, { name: proposal(await snapshotOf(page), "6").author, roles: { [SET]: "member" } });
  // On somebody else's page only their own can be picked.
  await page.goto(`/#/${SET}/p/8`);
  await recordAction(page, "Goes with");
  await sheetOf(page)
    .getByRole("button", { name: /^#8 goes with/ })
    .click();
  const authors = page.getByRole("dialog", { name: "#8 goes with", exact: true }).locator(".results small");
  await expect(authors.first()).toBeVisible();
  expect(new Set(await authors.allTextContents())).toEqual(new Set(["Imogen Vale"]));
  await page.keyboard.press("Escape");
  await page.goto(`/#/${SET}/p/6`);
  await recordAction(page, "Goes with");
  await expect(sheetOf(page).getByText("#6 goes with #4.3 (still to decide).")).toBeVisible();
  await sheetOf(page).getByRole("button", { name: "Take #6 out" }).click();
  await expect(sheetOf(page)).toHaveCount(0);
  expect(sent.map((s) => [s.path, s.body])).toEqual([["/api/proposal/14/goes-with", { set: SET, remove: true, seen: 912 }]]);
});

for (const who of [
  { name: "Nobody Here", roles: { [SET]: "member" } },
  { name: "Imogen Vale", roles: { [SET]: "nonvoting" } },
])
  test(`${who.name}, ${who.roles[SET]}, has no Goes with`, async ({ page }) => {
    await patch(page, (json) => tie(json, ["4.3", "6"]));
    await signIn(page, who);
    await page.goto(`/#/${SET}/p/6`);
    const rail = page.getByRole("complementary", { name: "Actions and history" });
    await expect(rail.getByRole("button", { name: "Comment", exact: true })).toBeVisible();
    const more = rail.getByRole("button", { name: "More actions" });
    if (await more.isVisible()) await more.click();
    await expect(page.getByRole("button", { name: "Goes with", exact: true })).toHaveCount(0);
  });

test("a group changed meanwhile keeps the sheet, redrawn, and the next save names what it now shows", async ({ page }) => {
  let joined = false;
  await patch(page, (json) => {
    if (joined) tie(json, ["6", "8"], 950);
  });
  const sent = await mockWrites(page, [{ path: /goes-with$/, status: 409, json: { error: "tie-changed" }, times: 1 }]);
  await signIn(page, chair);
  await page.goto(`/#/${SET}/p/4.2`);
  await recordAction(page, "Goes with");
  await choose(page, "4.2", /^#6 /);
  joined = true;
  const sheet = sheetOf(page);
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByRole("alert")).toContainText("nothing was saved");
  await expect(sheet.getByRole("alert")).toBeFocused();
  await expect(sheet.getByText("#4.2, #6 and #8 will go together.")).toBeVisible();
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  expect(sent.map((s) => s.body)).toEqual([
    { set: SET, add: "6", seen: 0 },
    { set: SET, add: "6", seen: 950 },
  ]);
});

test("declaring says it takes the proposal out of its group, and keeps what was typed when the group changed", async ({ page }) => {
  let grown = false;
  await patch(page, (json) => {
    Object.assign(proposal(json, "1"), { status: "recommended", locked: true });
    proposal(json, "1").statusHistory = [{ id: "800", status: "recommended", by: "Cleo Chair", date: "2026-11-19", revision: 1 }];
    tie(json, grown ? ["6", "8", "9"] : ["6", "8"], grown ? 960 : 950);
  });
  const sent = await mockWrites(page, [{ path: /minority-report$/, status: 409, json: { error: "tie-changed" }, times: 1 }]);
  await signIn(page, { name: "Pat Member", roles: { [SET]: "member" } });
  await page.goto(`/#/${SET}/p/6`);
  await recordAction(page, "Declare as minority report");
  const sheet = page.getByRole("dialog", { name: "Declare #6 a minority report" });
  await expect(sheet.getByText("Declaring takes #6 out of its group: it will no longer go with #8.")).toBeVisible();
  await sheet.getByRole("button", { name: /^Decision answered/ }).click();
  await page.getByRole("dialog", { name: "Decision answered" }).getByRole("button", { name: /^#1 / }).click();
  const note = sheet.getByRole("textbox", { name: /Anything you want to add/ });
  await note.fill("Except the proviso");
  grown = true;
  await sheet.getByRole("button", { name: "Declare", exact: true }).click();
  await expect(sheet.getByRole("alert")).toContainText("nothing was saved");
  await expect(sheet.getByText("it will no longer go with #8 and #9.")).toBeVisible();
  await expect(note).toHaveValue("Except the proviso");
  await sheet.getByRole("button", { name: "Declare", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(sent.map((s) => s.body["seen"])).toEqual([950, 960]);
});

/** The fixture as the page reads it. */
const snapshotOf = async (page: Page) => (await page.request.get("/data/snapshot.json")).json();

test("a proposal read in context says what it goes with, and offers nothing that would put the held selection aside", async ({ page }) => {
  await patch(page, (json) => tie(json, ["4.2", "8"]));
  await page.goto(`/#/${SET}/combine?sel=4.2&glance=1`); // the proposal page's link while another selection is held
  const notice = page.getByRole("complementary", { name: "Selection" }).locator(".notice", { hasText: "not selected" });
  await expect(notice).toContainText("#4.2 goes with #8 (still to decide), which is not selected.");
  await expect(notice.getByRole("button")).toHaveCount(0);
});

test("a competing version tied while its box was ticked keeps the box, so that it can be taken out", async ({ page }) => {
  let tied = false;
  await patch(page, (json) => {
    const text = json.sets.find((s: { id: string }) => s.id === SET).documents[0].base.text.split("\n");
    const near = text.findIndex((s: string) => s.startsWith("This body is called"));
    for (const id of ["4.0", "4.3"])
      Object.assign(proposal(json, id), { alternatives: [], edits: { bylaws: [[near, near + 1, [`Name ${id}.`]]] } });
    proposal(json, "4.1").alternatives = [];
    if (tied) tie(json, ["4.0", "4.3"]);
  });
  const sent = await mockWrites(page, [{ path: /alternatives$/, status: 409, json: { error: "goes-with" }, times: 1 }]);
  await signIn(page, chair);
  await page.goto(`/#/${SET}/p/4.0`);
  await recordAction(page, "Competing versions");
  const sheet = page.getByRole("dialog", { name: "Competing versions of #4.0" });
  const box = sheet.getByRole("checkbox", { name: /^#4\.3 / });
  await box.check();
  tied = true;
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet.getByText("The two go together, so they cannot be competing versions.")).toBeVisible();
  await expect(page.locator(".head .goes-with")).toHaveCount(1); // read again under the sheet
  await expect(box).toBeChecked();
  await box.click();
  await expect(box).toHaveCount(0); // and it is no choice any more
  await sheet.getByRole("button", { name: "Save" }).click();
  await expect(sheet).toHaveCount(0);
  expect(sent.map((s) => s.body["alternatives"])).toEqual([["4.3"], []]);
});
