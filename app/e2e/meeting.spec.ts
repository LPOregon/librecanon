import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { applyEdits } from "../core/edit/draft";
import { editsOf } from "../core/merge/difflib";
import { birthdayParty, patch, proposal, signIn } from "./helpers";

// Slice 4 of two-verbs: the chair walks the agenda in the meeting's bar, and it ends with a list for the minutes.
const EMAIL = "chair@example.org";
const CHAIR = { name: "Jeanne Sato", email: EMAIL, roles: { "birthday-party": "chair" } };
const KEY = `librecanon/meeting/${createHash("sha256").update(EMAIL).digest("hex")}/birthday-party`;
const DEBT = "No one may commit the Party to a debt above one thousand dollars that the budget does not provide for.";

type Sent = { path: string; body: Record<string, any> };
type Refusal = { path: RegExp; status?: number; error?: string; lost?: boolean; applied?: boolean; times?: number };

/**
 * A record that answers as the Worker does: only `ids` are in it (an `1a` amends `1`), each write is applied to it, and every read shows it.
 * `refuse` answers one write otherwise: a refusal, or no answer at all, applied or not.
 */
async function record(page: Page, ids: string[], setup: (json: any) => void = () => {}) {
  let next = 100;
  const sent: Sent[] = [];
  const later: Array<(json: any) => void> = [];
  const refusals: Refusal[] = [];
  let gate: Promise<void> | null = null;
  const by = CHAIR.name;
  const number = (json: any, n: number) => birthdayParty(json).proposals.find((p: any) => p.number === n);
  await patch(page, (json) => {
    const set = birthdayParty(json);
    set.proposals = set.proposals.filter((p: any) => ids.includes(p.id));
    for (const p of set.proposals) if (/^\d+[a-z]$/.test(p.id)) Object.assign(p, { parentId: p.id.slice(0, -1), depth: 1 });
    setup(json);
    for (const apply of later) apply(json);
  });
  const effect = (path: string, b: Record<string, any>): ((json: any) => void) => {
    const id = String(next++);
    const n = Number(/proposal\/(\d+)\//.exec(path)?.[1] ?? b["number"]);
    if (path.endsWith("/fold"))
      return (json) => {
        Object.assign(number(json, n), { state: "closed", folded: true });
        number(json, n).stateHistory.push({ id, event: "fold", by, date: b["date"] });
      };
    if (path.endsWith("/hold-over"))
      return (json) => number(json, n).stateHistory.push({ id, event: "held-over", by, date: b["date"], to: b["to"], note: b["note"] });
    if (path.endsWith("/hold-over/undo"))
      return (json) => number(json, n).stateHistory.push({ id, event: "hold-undone", by, date: b["date"], undoes: String(b["event"]) });
    if (path.endsWith("/agree"))
      return (json) => {
        const p = number(json, n);
        const { text, sha } = birthdayParty(json).documents[0].base;
        const edits = { bylaws: editsOf(text.split("\n"), b["changes"][0].text.split("\n")) };
        const bound = (boundRev: number, was: unknown) => ({ boundRev, baseShas: { bylaws: sha }, blanks: {}, edits: was });
        p.considerationHistory.push({
          id,
          action: "agree",
          boundRev: p.revision + 1,
          wording: bound(p.revision + 1, "current"),
          fromRev: p.revision,
          fromWording: bound(p.revision, { bylaws: { baseSha: sha, edits: p.edits.bylaws } }),
          by,
          date: "2026-12-25",
        });
        Object.assign(p, { edits, revision: p.revision + 1 });
      };
    if (b["event"] === "consider")
      return (json) => {
        const p = number(json, n);
        for (const eventId of b["reopens"]) {
          const over = birthdayParty(json).proposals.find((x: any) => x.statusHistory.some((e: any) => e.id === String(eventId)));
          over.statusHistory.push({ id: `${id}.5`, status: "discussing", reconsiders: String(eventId), date: b["date"], by });
          over.status = "discussing";
        }
        p.locked = true;
        p.considerationHistory.push({ id, action: "begin", boundRev: p.revision, by, date: b["date"] });
      };
    const { status, date, note, consensus, withoutObjection, tally, reconsidersEventId } = b;
    return (json) => {
      const p = number(json, n);
      if (reconsidersEventId !== undefined) {
        p.status = p.parentId ? "pending" : "discussing";
        p.statusHistory.push({ id, status: p.status, reconsiders: String(reconsidersEventId), date, note, by });
        return;
      }
      const asAmended = birthdayParty(json).proposals.some((x: any) => x.parentId === p.id && x.folded);
      Object.assign(p, { locked: true, status });
      p.statusHistory.push({
        id,
        status,
        date,
        by,
        boundRev: p.revision,
        ...(consensus && { consensus }),
        ...(withoutObjection && { withoutObjection }),
        ...(tally && { tally }),
        ...(asAmended && { asAmended }),
      });
    };
  };
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() !== "POST") return route.fallback();
    const body = req.postDataJSON() ?? {};
    sent.push({ path, body });
    if (gate) await gate;
    const refusal = refusals.find((r) => (r.times ?? 1) > 0 && r.path.test(path));
    if (refusal) refusal.times = (refusal.times ?? 1) - 1;
    if (!refusal || refusal.applied) later.push(effect(path, body));
    if (refusal?.lost) return route.abort();
    if (refusal) return route.fulfill({ status: refusal.status ?? 409, json: { error: refusal.error } });
    return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  return {
    sent,
    paths: () => sent.map((s) => s.path.replace("/api/", "")),
    /** What someone else does meanwhile: seen at the next read. */
    also: (apply: (json: any) => void) => later.push(apply),
    refuse: (r: Refusal) => refusals.push(r),
    /** Holds every answer until the returned function is called. */
    slow: () => {
      let open = () => {};
      gate = new Promise((done) => (open = done));
      return () => ((gate = null), open());
    },
  };
}

const bar = (page: Page) => page.getByRole("region", { name: "Meeting", exact: true });
const press = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true }).click();
const what = (page: Page) => bar(page).locator(".what");
const counter = (page: Page) => bar(page).locator(".meta", { hasText: / decided$/ });
const agenda = (page: Page) => bar(page).getByRole("button", { name: /^(List of items|Close the list)$/ });
const minutes = (page: Page) => page.getByRole("region", { name: /^For the minutes/ });
const note = (page: Page, id: string) => page.locator(`.margin-card[data-proposal-id="${id}"]`).first();
const toText = async (page: Page, query = "") => {
  await page.goto(`/#/birthday-party/text${query}`);
  await expect(page.locator(".doc .line").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /open account menu/i })).toBeVisible();
};
const start = async (page: Page) => {
  await signIn(page, CHAIR);
  await toText(page);
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(bar(page)).toBeVisible();
};
/** An outcome, then how it was decided. */
const decide = async (page: Page, outcome: string, manner = "By consensus") => {
  await press(page, outcome);
  await press(page, manner);
};
const adoptedAgainst = (json: any, id: string, status: string, eventId = "9") =>
  Object.assign(proposal(json, id), {
    locked: true,
    status,
    statusHistory: [{ id: eventId, status, date: "2026-12-20", by: "Chris Chair", consensus: true }],
  });

for (const [name, viewport] of [
  ["desktop", { width: 1360, height: 900 }],
  ["phone", { width: 360, height: 740 }],
] as const)
  test(`a whole agenda, and the list for the minutes (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const world = await record(page, ["1", "1a", "2", "3", "5"]);
    await start(page);
    await expect(page.getByText("Meeting in progress. The bar at the bottom walks through what is left to decide.")).toBeVisible();
    await expect(page.getByRole("group", { name: "What to show" })).toHaveCount(0);
    await expect(counter(page)).toHaveText("Item 1 of 5 · 0 decided");
    await expect(what(page)).toContainText("amendment to #1");
    await expect(what(page)).toBeFocused();

    // An adopted amendment waits for the chair to go on, and is folded then.
    await decide(page, "Adopted", "Without objection");
    await expect(bar(page)).toContainText("Last recorded: #1a, Adopted.");
    await expect(counter(page)).toHaveText("Item 1 of 5 · 1 decided");
    expect(world.paths()).toEqual(["status"]);
    await press(page, "Next item");
    await expect(counter(page)).toHaveText("Item 2 of 5 · 1 decided");
    expect(world.paths()).toEqual(["status", "proposal/2/fold"]);
    await expect(bar(page)).not.toContainText("Last recorded");

    // A slip is taken back, and decided again.
    await decide(page, "Not recommended");
    await expect(counter(page)).toHaveText("Item 3 of 5 · 2 decided");
    await press(page, "Undo");
    await expect(counter(page)).toHaveText("Item 2 of 5 · 1 decided");
    await expect(what(page)).toContainText("#1");
    await expect(bar(page).getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
    // A changed paragraph is typed on in place.
    await note(page, "1").getByRole("button", { name: "Change the wording" }).click();
    const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
    await field.fill(`${await field.inputValue()} Settled in the room.`);
    await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Record as agreed wording" }).click();
    await expect(field).toHaveCount(0);
    await expect(counter(page)).toHaveText("Item 2 of 5 · 1 decided");
    await press(page, "Recommended");
    await bar(page).getByLabel("Yes", { exact: true }).fill("7");
    await bar(page).getByLabel("No", { exact: true }).fill("2");
    await bar(page).getByLabel("Abstain", { exact: true }).fill("0");
    await press(page, "Record count");

    // Agreed wording keeps the item, which is then decided. Added words take a click and are typed on in their paragraph.
    await expect(counter(page)).toHaveText("Item 3 of 5 · 2 decided");
    await page.locator(".doc ins[data-owners='2']").first().click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(/one-fourth of its members\. The Secretary shall send/);
    await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Discard" }).click();
    await note(page, "2").getByRole("button", { name: "Change the wording" }).click();
    await field.fill(`${await field.inputValue()} Agreed at the table.`);
    await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Record as agreed wording" }).click();
    await expect(field).toHaveCount(0);
    await expect(counter(page)).toHaveText("Item 3 of 5 · 2 decided");
    await decide(page, "Recommended");

    await expect(counter(page)).toHaveText("Item 4 of 5 · 3 decided");
    await press(page, "Hold over");
    await bar(page).getByLabel(/until/i).fill("2099-01-14");
    await bar(page).getByRole("textbox", { name: /why/i }).fill("Waiting for the treasurer.");
    await bar(page).getByRole("button", { name: "Hold over", exact: true }).last().click();
    await expect(counter(page)).toHaveText("Item 5 of 5 · 3 decided");
    await decide(page, "Not recommended");

    await expect(what(page)).toHaveText("Nothing is left to decide. 1 held over.");
    await expect(bar(page).getByRole("button", { name: "Next item" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await press(page, "End meeting");
    await expect(bar(page)).toHaveCount(0);
    await expect(minutes(page).getByRole("heading")).toBeFocused();
    const lines = await minutes(page).getByRole("listitem").allTextContents();
    expect(lines.map((l) => l.replace(/^(#\S+) .*?: (?=Adopted|Recommended|Not rec|wording|held)/, "$1 "))).toEqual([
      "#1a Adopted, without objection; folded into #1",
      "#1 wording agreed, adds “Settled in the room.”",
      expect.stringMatching(/^#1 Recommended, .*7.*2.*0/),
      "#2 wording agreed, adds “Agreed at the table.”",
      "#2 Recommended, by consensus",
      "#3 held over until 14 Jan 2099 (Waiting for the treasurer)",
      "#5 Not recommended, by consensus",
    ]);

    // Every write carries the chair's own day: without one the Worker takes the UTC day.
    const day = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
    expect(world.sent.filter((s) => s.path.endsWith("/agree")).map((s) => s.body["date"])).toEqual([day, day]);

    await page.reload();
    await expect(minutes(page).getByRole("listitem")).toHaveCount(7);
    await expect(page.getByRole("button", { name: "Start meeting" })).toHaveCount(0);
    await minutes(page).getByRole("button", { name: "Dismiss" }).click();
    await expect(minutes(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Start meeting" })).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  });

test("a member is not offered a meeting, and one kept in the browser is not shown to them", async ({ page }) => {
  await record(page, ["1", "2"]);
  await page.addInitScript(([k]) => localStorage.setItem(k!, JSON.stringify({ since: 0, items: ["1"], cur: "1" })), [KEY]);
  await signIn(page, { ...CHAIR, roles: { "birthday-party": "member" } });
  await toText(page);
  await expect(page.getByRole("button", { name: "Start meeting" })).toHaveCount(0);
  await expect(bar(page)).toHaveCount(0);
});

test("a meeting about a record since replaced by an older one is gone", async ({ page }) => {
  await record(page, ["1", "2"]);
  await page.addInitScript(([k]) => localStorage.setItem(k!, JSON.stringify({ since: 99999, items: ["1", "gone"], cur: "gone" })), [KEY]);
  await signIn(page, CHAIR);
  await toText(page);
  await expect(page.getByRole("button", { name: "Start meeting" })).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
});

test("the meeting survives a reload, and the agenda jumps", async ({ page }) => {
  await record(page, ["1", "2", "3"]);
  await start(page);
  await press(page, "Next item");
  await expect(what(page)).toContainText("#2");
  await page.reload();
  await expect(counter(page)).toHaveText("Item 2 of 3 · 0 decided");
  await agenda(page).click();
  await expect(agenda(page)).toHaveAttribute("aria-expanded", "true");
  await expect(bar(page).getByRole("listitem").nth(1).getByRole("button")).toHaveAttribute("aria-current", "true");
  // Escape shuts the list, and so does picking the item already in the bar; the button keeps the focus both times.
  await page.keyboard.press("Escape");
  await expect(agenda(page)).toHaveAttribute("aria-expanded", "false");
  await expect(agenda(page)).toBeFocused();
  await agenda(page).click();
  await bar(page).getByRole("listitem").nth(1).getByRole("button").click();
  await expect(agenda(page)).toHaveAttribute("aria-expanded", "false");
  await expect(agenda(page)).toBeFocused();
  await expect(what(page)).toContainText("#2");
  await agenda(page).click();
  await bar(page).getByRole("listitem").nth(2).getByRole("button").click();
  await expect(what(page)).toContainText("#3");
  await expect(what(page)).toBeFocused();
  await expect(bar(page).getByRole("listitem")).toHaveCount(0);
  await expect(page.locator(".text-row.is-now")).toHaveCount(1);
  await expect(page.locator(".text-row.is-now")).toBeInViewport();
  await press(page, "Previous item");
  await expect(what(page)).toContainText("#2");
});

test("an item that comes up meanwhile joins without renumbering what is decided", async ({ page }) => {
  let joined = false;
  const world = await record(page, ["1", "2", "3"], (json) => {
    if (!joined) birthdayParty(json).proposals = birthdayParty(json).proposals.filter((p: any) => p.id !== "2");
  });
  await start(page);
  await expect(counter(page)).toHaveText("Item 1 of 2 · 0 decided");
  joined = true;
  await decide(page, "Recommended");
  await expect(counter(page)).toHaveText("Item 2 of 3 · 1 decided");
  expect(world.sent).toHaveLength(1);
});

test("words typed and not sent refuse every way of going on", async ({ page }) => {
  await page.clock.install();
  const world = await record(page, ["1", "2", "3"]);
  await signIn(page, CHAIR);
  await toText(page);
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  const type = async () => {
    await page.locator(".doc p[data-para]", { hasText: DEBT }).click();
    await field.fill(DEBT.replace("one", "two"));
  };
  const refused = async (act: () => Promise<void>) => {
    // The last one's toast has gone, so what shows is this one's.
    await page.clock.fastForward(7000);
    await expect(page.locator(".toast")).toHaveCount(0);
    await act();
    await expect(page.locator(".toast")).toContainText("Propose or discard your change first.");
  };
  await type();
  await refused(() => page.getByRole("button", { name: "Start meeting" }).click());
  await expect(bar(page)).toHaveCount(0);
  await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Discard" }).click();
  await page.getByRole("button", { name: "Start meeting" }).click();
  await decide(page, "Recommended");
  await expect(what(page)).toContainText("#2");
  await type();
  for (const name of ["Next item", "Previous item", "Undo", "End meeting"]) await refused(() => press(page, name));
  await refused(async () => {
    await agenda(page).click();
    await bar(page).getByRole("listitem").nth(2).getByRole("button").click();
  });
  await refused(() => decide(page, "Recommended"));
  await expect(what(page)).toContainText("#2");
  expect(world.sent).toHaveLength(1);
  // Nor does an ended meeting resume over them, and dismissing its list leaves the keyboard on Start meeting.
  await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Discard" }).click();
  await press(page, "End meeting");
  await type();
  await refused(() => minutes(page).getByRole("button", { name: "Resume meeting" }).click());
  await expect(bar(page)).toHaveCount(0);
  await minutes(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("button", { name: "Start meeting" })).toBeFocused();
});

test("adopting an amendment and undoing it folds nothing", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  await start(page);
  await decide(page, "Adopted");
  await press(page, "Undo");
  await expect(bar(page).getByRole("button", { name: "Adopted", exact: true })).toBeVisible();
  await press(page, "Next item");
  await expect(what(page)).toContainText("#1");
  expect(world.paths()).toEqual(["status", "status"]);
  expect(world.sent[1]!.body).toMatchObject({ reconsidersEventId: 100, note: "Recorded in error", reopens: [] });
  // The proposal still waits for its amendment, and the bar goes there.
  await press(page, "Go to #1a");
  await expect(what(page)).toContainText("#1a");
});

test("a refused fold is said once, and going on again leaves it", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  world.refuse({ path: /\/fold$/, error: "fold-conflict" });
  await start(page);
  await decide(page, "Adopted");
  await press(page, "Next item");
  await expect(bar(page).getByRole("alert")).toBeVisible();
  await expect(what(page)).toContainText("#1a");
  await expect(bar(page).getByRole("button", { name: "Fold in", exact: true })).toBeVisible();
  await press(page, "Next item");
  await expect(what(page)).toContainText("#1");
  await expect(what(page)).not.toContainText("amendment");
  expect(world.paths()).toEqual(["status", "proposal/2/fold"]);
  // The parent offers it again.
  await press(page, "Fold in");
  await expect(bar(page).getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
  expect(world.paths()).toEqual(["status", "proposal/2/fold", "proposal/2/fold"]);
});

test("a refused fold is tried again once the amendment is undone and adopted again", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  world.refuse({ path: /\/fold$/, error: "fold-conflict" });
  await start(page);
  await decide(page, "Adopted");
  await press(page, "Next item");
  await expect(bar(page).getByRole("alert")).toBeVisible();
  await press(page, "Undo");
  await decide(page, "Adopted");
  await expect(bar(page)).toContainText("Last recorded: #1a, Adopted.");
  await press(page, "Next item");
  await expect(what(page)).not.toContainText("amendment");
  expect(world.paths()).toEqual(["status", "proposal/2/fold", "status", "status", "proposal/2/fold"]);
});

test("a second press while a result is being sent sends nothing more", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  await start(page);
  const release = world.slow();
  await press(page, "Recommended");
  await bar(page).getByRole("button", { name: "By consensus" }).dblclick();
  for (const name of ["Next item", "End meeting"]) await expect(bar(page).getByRole("button", { name })).toBeDisabled();
  release();
  await expect(what(page)).toContainText("#2");
  expect(world.sent).toHaveLength(1);
});

test("a result with no answer is checked before the chair goes on, and Undo then reaches it", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  world.refuse({ path: /\/status$/, lost: true, applied: true });
  await start(page);
  await decide(page, "Not recommended");
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeDisabled();
  await expect(what(page)).toContainText("#1");
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page)).toContainText("Last recorded: #1, Not recommended.");
  await expect(what(page)).toContainText("#2");
  expect(world.sent).toHaveLength(1);
});

test("a lost result on a proposal with a folded amendment is recognised", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  await start(page);
  await decide(page, "Adopted");
  await press(page, "Next item");
  await expect(what(page)).not.toContainText("amendment");
  world.refuse({ path: /\/status$/, lost: true, applied: true });
  await decide(page, "Recommended");
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page)).toContainText("Last recorded: #1, Recommended.");
  await expect(what(page)).toContainText("#2");
});

test("a lost result that was never recorded is asked for again", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  world.refuse({ path: /\/status$/, lost: true });
  await start(page);
  await decide(page, "Not recommended");
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeDisabled();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeEnabled();
  await expect(what(page)).toContainText("#1");
  await expect(bar(page)).not.toContainText("Last recorded");
});

test("a lost result that someone else recorded otherwise is not taken for this one", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  world.refuse({ path: /\/status$/, lost: true });
  await start(page);
  await decide(page, "Not recommended");
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeDisabled();
  world.also((json) => adoptedAgainst(json, "1", "recommended", "90"));
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeEnabled();
  await expect(what(page)).toContainText("#1");
  await expect(bar(page)).not.toContainText("Last recorded");
});

test("a lost hold-over goes on once the record shows it", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  world.refuse({ path: /hold-over$/, lost: true, applied: true });
  await start(page);
  await press(page, "Hold over");
  await bar(page).locator('input[type="date"]').fill("2099-01-14");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  await bar(page).locator("form button.btn:not(.is-plain)").click();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(what(page)).toContainText("#2");
  expect(world.sent).toHaveLength(1);
});

test("Undo takes a hold-over back, and the item is on the agenda again and undecided", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  await start(page);
  await press(page, "Hold over");
  await bar(page).locator('input[type="date"]').fill("2099-01-14");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  await bar(page).locator("form button.btn:not(.is-plain)").click();
  await expect(what(page)).toContainText("#2");
  await expect(bar(page)).toContainText("Last recorded: #1, held over.");
  await press(page, "Undo");
  await expect(what(page)).toContainText("#1");
  await expect(bar(page)).not.toContainText("Last recorded");
  await expect(bar(page).getByRole("button", { name: "Hold over" })).toBeEnabled();
  expect(world.paths()).toEqual(["proposal/1/hold-over", "proposal/1/hold-over/undo"]);
  expect(world.sent[1]).toMatchObject({ body: { set: "birthday-party", event: 100 } });
});

test("a lost Undo of a hold-over is settled by checking the record", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  world.refuse({ path: /hold-over\/undo$/, lost: true, applied: true });
  await start(page);
  await press(page, "Hold over");
  await bar(page).locator('input[type="date"]').fill("2099-01-14");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  await bar(page).locator("form button.btn:not(.is-plain)").click();
  await press(page, "Undo");
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeDisabled();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeEnabled();
  await expect(what(page)).toContainText("#1");
  await expect(bar(page)).not.toContainText("Last recorded");
  expect(world.sent).toHaveLength(2);
});

test("a fold that never reached the record is tried again, also by End meeting", async ({ page }) => {
  const world = await record(page, ["1", "1a"]);
  world.refuse({ path: /\/fold$/, error: "stale-revision" });
  await start(page);
  await decide(page, "Adopted");
  await press(page, "End meeting");
  await expect(bar(page).getByRole("alert")).toBeVisible();
  await press(page, "End meeting");
  await expect(minutes(page)).toContainText("folded into #1");
  expect(world.paths()).toEqual(["status", "proposal/2/fold", "proposal/2/fold"]);
});

test("after a reload an adopted amendment is still folded on leaving it", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  await start(page);
  await decide(page, "Adopted");
  await expect(bar(page)).toContainText("Last recorded: #1a");
  await page.reload();
  await expect(what(page)).toContainText("#1a");
  await press(page, "Next item");
  await expect(what(page)).not.toContainText("amendment");
  expect(world.paths()).toEqual(["status", "proposal/2/fold"]);
});

test("words typed in the bar's form are not lost by going on; an untouched form is", async ({ page }) => {
  await record(page, ["1", "2"]);
  await start(page);
  await press(page, "Hold over");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  for (const name of ["Next item", "End meeting"]) {
    await press(page, name);
    await expect(page.locator(".toast")).toContainText("Record what you typed, or press Back, first.");
    await expect(bar(page).getByLabel("Why?")).toHaveValue("waiting for counsel");
  }
  await press(page, "Back");
  await press(page, "Hold over");
  await press(page, "Next item");
  await expect(what(page)).toContainText("#2");
});

test("an answer that comes after another tab moved on settles its own item only", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  await start(page);
  const release = world.slow();
  await decide(page, "Recommended");
  await expect.poll(() => world.sent.length).toBe(1);
  await page.evaluate((key) => {
    const old = localStorage.getItem(key)!;
    const now = JSON.stringify({ ...JSON.parse(old), cur: "2" });
    localStorage.setItem(key, now);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: now }));
  }, KEY);
  await expect(what(page)).toContainText("#2");
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeDisabled();
  release();
  await expect(bar(page)).toContainText("Last recorded: #1, Recommended.");
  await expect(what(page)).toContainText("#2");
});

test("what joins a finished agenda is offered, and an ended meeting resumes as one list", async ({ page }) => {
  const world = await record(page, ["1", "2"], (json) => (proposal(json, "2").state = "withdrawn"));
  await start(page);
  await decide(page, "Recommended");
  await expect(what(page)).toHaveText(/Nothing is left to decide/);
  await press(page, "End meeting");
  await expect(minutes(page)).toBeVisible(); // ending reads the record again: #2 comes back only after that
  world.also((json) => (proposal(json, "2").state = "open"));
  await page.reload();
  await minutes(page).getByRole("button", { name: "Resume meeting" }).click();
  await expect(bar(page)).toBeVisible();
  await expect(what(page)).toHaveText(/1 left to decide\./);
  await press(page, "Next item");
  await expect(what(page)).toContainText("#2");
  await decide(page, "Not recommended");
  await press(page, "End meeting");
  await expect(minutes(page).getByRole("listitem")).toHaveCount(2);
});

test("Undo that reopens a decision above asks why, with nothing filled in", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  await start(page);
  await decide(page, "Adopted");
  await expect(bar(page)).toContainText("Last recorded: #1a, Adopted.");
  world.also((json) => adoptedAgainst(json, "1", "recommended", "150"));
  world.also((json) => (proposal(json, "1a").status = "adopted"));
  await page.reload();
  await press(page, "Undo");
  await expect(bar(page).getByLabel("Why reopen it?")).toHaveValue("");
  expect(world.sent).toHaveLength(1);
});

test("started from the adopted text alone, the first item is shown in the text", async ({ page }) => {
  await record(page, ["1", "2"]);
  await signIn(page, CHAIR);
  await toText(page, "?view=adopted");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(note(page, "1").locator(".note-head")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".text-row.is-now")).toBeInViewport();
});

test("an item withdrawn elsewhere shows so, and Next goes on", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  await start(page);
  world.also((json) =>
    Object.assign(proposal(json, "1"), {
      state: "withdrawn",
      stateHistory: [{ id: "90", event: "withdraw", by: "Wren Ashby", date: "2026-12-25" }],
    }),
  );
  world.refuse({ path: /\/status$/, error: "closed" });
  await decide(page, "Recommended");
  await expect(bar(page)).toContainText("#1 is withdrawn.");
  await press(page, "Next item");
  await expect(what(page)).toContainText("#2");
});

test("an amendment to a decided proposal is opened, which reopens it, and then decided", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"], (json) => adoptedAgainst(json, "1", "recommended"));
  await start(page);
  await expect(counter(page)).toHaveText(/^Item 1 of 3/);
  await expect(bar(page)).toContainText("reopens #1");
  await press(page, "Open the vote");
  await decide(page, "Rejected");
  await expect(what(page)).toContainText("#1");
  await expect(bar(page).getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
  expect(world.sent[0]!.body).toMatchObject({ event: "consider", reopens: [9] });
});

test("a competing recommendation is named before anything is chosen", async ({ page }) => {
  await record(page, ["5", "5-alt"], (json) => adoptedAgainst(json, "5-alt", "recommended"));
  await start(page);
  await expect(what(page)).toContainText("#5");
  await expect(bar(page)).toContainText("Competes with #5-alt (Recommended): only one of them can pass.");
});

test("the current item's own words are drawn where it competes with others", async ({ page }) => {
  await record(page, ["5", "5-alt"]);
  await start(page);
  await expect(what(page)).toContainText("#5");
  const contested = page.locator('.doc .contested[data-owners~="5"]').first();
  await expect(contested.locator("xpath=following-sibling::*[1]")).toContainText("2 proposed versions");
  await expect(contested.locator("ins, del").first()).toBeVisible();
});

test("the current item's step is only in the bar", async ({ page }) => {
  // #2's vote is open, so its card has the result buttons.
  await record(page, ["1", "1a", "2"], (json) => (proposal(json, "2").locked = true));
  await start(page);
  await expect(note(page, "1").locator(".note-head")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[data-step="1a"]')).toHaveCount(1);
  await expect(bar(page).locator('[data-step="1a"]')).toBeVisible();
  await expect(note(page, "1").locator('[data-step="1"]')).toBeVisible();
  // A card that is not the bar's item says so before its result buttons; the bar's item offers another version.
  await note(page, "2").click();
  await expect(note(page, "2").locator('[data-step="2"]')).toContainText("This is #2, not the item in the bar.");
  await expect(bar(page).getByRole("link", { name: "Propose another version" })).toHaveAttribute("href", "#/birthday-party/p/1a");
});

test("a meeting ended in another tab ends here", async ({ page, context }) => {
  await record(page, ["1", "2"]);
  await start(page);
  const other = await context.newPage();
  await record(other, ["1", "2"]);
  await signIn(other, CHAIR);
  await toText(other);
  await expect(bar(other)).toBeVisible();
  await press(other, "End meeting");
  await expect(bar(page)).toHaveCount(0);
  await expect(minutes(page)).toContainText("Nothing was recorded at this meeting.");
});

test("the list is copied, and says so when it cannot be", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { copied: string[]; refuse: boolean };
    w.copied = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t: string) => (w.refuse ? Promise.reject(new Error("no")) : void w.copied.push(t)) },
    });
  });
  await record(page, ["1", "2"]);
  await start(page);
  await decide(page, "Recommended");
  await decide(page, "Not recommended");
  await press(page, "End meeting");
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  await expect(page.locator(".toast")).toContainText("Copied.");
  const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied);
  expect(copied).toEqual([(await minutes(page).getByRole("listitem").allTextContents()).join("\n")]);
  await page.evaluate(() => ((window as unknown as { refuse: boolean }).refuse = true));
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  await expect(minutes(page).getByRole("alert")).toHaveText("Could not copy. Select the list and copy it.");
});

test("the bar covers neither the end of the text nor the Contents button on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await record(page, ["1", "2"]);
  await start(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const box = async (sel: string) => (await page.locator(sel).last().boundingBox())!;
  const top = (await bar(page).boundingBox())!.y;
  const lastLine = await box(".doc .line");
  expect(lastLine.y + lastLine.height).toBeLessThanOrEqual(top);
  await page.evaluate(() => window.scrollTo(0, 600));
  const contents = page.getByRole("button", { name: "Contents", exact: true });
  await expect(contents).toBeVisible();
  const c = (await contents.boundingBox())!;
  expect(c.y + c.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y);
});

test("an item with no place in the text is still decided from the bar", async ({ page }) => {
  await record(page, ["2", "3"], (json) => (proposal(json, "3").edits = {}));
  await start(page);
  await press(page, "Next item");
  await expect(what(page)).toContainText("#3");
  await expect(page.locator(".text-row.is-now")).toHaveCount(0);
  await decide(page, "Recommended");
  await expect(counter(page)).toHaveText("Item 1 of 2 · 1 decided");
});

for (const [name, viewport] of [
  ["desktop", { width: 1360, height: 900 }],
  ["phone", { width: 360, height: 740 }],
] as const)
  test(`using the bar leaves the text where it is, and typing stays above the bar (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await record(page, ["1", "2", "3"]);
    await start(page);
    await press(page, "Next item");
    await expect(page.locator(".text-row.is-now")).toBeInViewport();
    const at = () => page.evaluate(() => window.scrollY);
    const before = await at();
    for (const open of ["Recommended", "Hold over"]) {
      await bar(page).getByRole("button", { name: open, exact: true }).focus();
      await page.keyboard.press("Enter");
      await expect(bar(page).locator("form input").first()).toBeFocused();
      await page.keyboard.press("Tab");
      expect(await at()).toBe(before);
      await press(page, "Back");
    }
    await agenda(page).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    expect(await at()).toBe(before);
    await agenda(page).click();

    await page.locator(".doc p[data-para]", { hasText: DEBT }).click();
    const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
    // The end of the words, not of the wrapped line the caret is on.
    await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
    await field.pressSequentially(" More words than the paragraph had before.".repeat(12));
    // The last line of words: the field's own padding may go under the bar.
    const end = await field.evaluate((el) => {
      const { paddingBottom, borderBottomWidth } = getComputedStyle(el);
      return el.getBoundingClientRect().bottom - parseFloat(paddingBottom) - parseFloat(borderBottomWidth);
    });
    expect(end).toBeLessThanOrEqual((await bar(page).boundingBox())!.y);
  });

test("Next and Previous walk the same list, and Next stops at its end", async ({ page }) => {
  await record(page, ["1", "2", "3"]);
  await start(page);
  await press(page, "Next item");
  await press(page, "Hold over");
  await bar(page).locator('input[type="date"]').fill("2099-01-14");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  await bar(page).locator("form button.btn:not(.is-plain)").click();
  await expect(what(page)).toContainText("#3");
  await press(page, "Previous item");
  await expect(what(page)).toContainText("#2");
  await press(page, "Previous item");
  await expect(what(page)).toContainText("#1");
  // The held item is still on the walk: Next does not skip what is settled.
  await press(page, "Next item");
  await expect(what(page)).toContainText("#2");
  await expect(bar(page)).toContainText("Held over until");
  await press(page, "Next item");
  await expect(what(page)).toContainText("#3");
  await expect(bar(page).getByRole("button", { name: "Next item" })).toBeDisabled();
  await expect(bar(page)).toContainText("1 earlier item is left to decide.");
  // Deciding the last goes back to what is left.
  await decide(page, "Recommended");
  await expect(what(page)).toContainText("#1");
});

test("the list opens at the current item, and picking that item or closing the editor shows it again", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await record(page, ["1", "1a", "2", "3", "5", "5-alt", "6", "7", "8", "9", "10", "11", "12"]);
  await start(page);
  const rows = bar(page).getByRole("listitem");
  await counter(page).click();
  await rows.last().getByRole("button").click();
  const current = page.locator(".text-row.is-now");
  await expect(current).toBeInViewport();
  await counter(page).click();
  await expect(rows.last().getByRole("button")).toBeInViewport({ ratio: 1 });
  await expect(agenda(page)).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(current).not.toBeInViewport();
  await rows.last().getByRole("button").click();
  await expect(current).toBeInViewport();

  // A new paragraph opens the full editor in place of the text; its Cancel comes back to the item, far down the document.
  await counter(page).click();
  await rows.filter({ hasText: "#7 " }).getByRole("button").click();
  await note(page, "7").getByRole("button", { name: "Change the wording" }).click();
  await page.getByRole("button", { name: "Record agreed wording in the full editor" }).click();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(current).toBeInViewport();
});

test("starting a meeting puts the way back from a Contents jump away", async ({ page }) => {
  await record(page, ["2", "3"]);
  await signIn(page, CHAIR);
  await toText(page);
  const back = page.getByRole("button", { name: "Back to where you were" });
  // A way back to somewhere neither the Start button nor the first item is: reaching either does not count as going back.
  await page.evaluate(() => window.scrollTo({ top: 3000, behavior: "instant" }));
  await page.getByRole("navigation", { name: "Contents" }).getByRole("button").last().click();
  await expect(back).toBeVisible();
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(bar(page)).toBeVisible();
  await expect(back).toHaveCount(0);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test("a tapped button does not stay shaded", async ({ page }) => {
    await record(page, ["1", "2", "3"]);
    await start(page);
    // A boxed button: a plain one paints over its hover colour anyway.
    const next = bar(page).getByRole("button", { name: "Next item" });
    const rest = await next.evaluate((e) => getComputedStyle(e).backgroundColor);
    await next.tap();
    await expect(what(page)).toContainText("#2");
    // A real phone leaves :hover on what was tapped; headless Chromium does not, so the pointer is put there.
    await next.hover();
    await expect(next).toHaveCSS("background-color", rest);
  });
});

test("words in a paragraph that a rewrite adds take a click", async ({ page }) => {
  await record(page, ["2"], (json) => {
    const base = birthdayParty(json).documents[0].base.text.split("\n");
    proposal(json, "2").edits.bylaws = [[155, 156, [base[155], "", "A new closing paragraph."]]];
  });
  await start(page);
  await page.locator(".doc ins[data-owners='2']", { hasText: "closing paragraph" }).click();
  await expect(page.getByRole("textbox", { name: "Wording of this paragraph" })).toHaveValue(/A new closing paragraph\./);
});

test("on a small phone the bar lets go of the edge while a paragraph is typed on, and takes it back", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await record(page, ["1", "2"]);
  await start(page);
  const position = () => bar(page).evaluate((el) => getComputedStyle(el).position);
  expect(await position()).toBe("sticky");
  await note(page, "1").getByRole("button", { name: "Change the wording" }).click();
  const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.type(" Settled in the room.");
  const card = page.getByRole("region", { name: "Your change" });
  await expect(card.getByText("Nothing is sent until you press Record as agreed wording below.")).toBeVisible();
  const send = card.getByRole("button", { name: "Record as agreed wording", exact: true });
  await expect(send).toBeInViewport({ ratio: 1 });
  const button = (await send.boundingBox())!;
  expect(button.y + button.height).toBeLessThanOrEqual((await page.locator("nav.nav").boundingBox())!.y);
  // Nothing lies over it: the meeting bar and the tabs are both pinned to that edge.
  expect(
    await send.evaluate((el) =>
      el.contains(document.elementFromPoint(el.getBoundingClientRect().x + 2, el.getBoundingClientRect().bottom - 2)),
    ),
  ).toBe(true);
  expect(await position()).toBe("static");
  await card.getByRole("button", { name: "Discard" }).click();
  expect(await position()).toBe("sticky");
});

test("a refused Previous item keeps the focus, after the list has been used", async ({ page }) => {
  await record(page, ["1", "2", "3"]);
  await start(page);
  await agenda(page).click();
  await bar(page).getByRole("listitem").nth(1).getByRole("button").click();
  await expect(what(page)).toContainText("#2");
  await press(page, "Hold over");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  const previous = bar(page).getByRole("button", { name: "Previous item" });
  await previous.click();
  await expect(page.getByText("Record what you typed, or press Back, first.")).toBeVisible();
  await expect(previous).toBeFocused();
});

test("a proposal page says a meeting is on and leads back to the bar", async ({ page }) => {
  await record(page, ["1", "2"]);
  await signIn(page, CHAIR);
  const back = page.getByRole("link", { name: "Back to the meeting" });
  await page.goto("/#/birthday-party/p/1");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(back).toHaveCount(0);
  await toText(page);
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(what(page)).toContainText("#1");
  await page.evaluate(() => (location.hash = "#/birthday-party/p/2"));
  await back.click();
  await expect(what(page)).toContainText("#1");
});
