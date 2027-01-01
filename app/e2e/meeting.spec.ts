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
type Refusal = {
  path: RegExp;
  status?: number;
  error?: string;
  problems?: string[];
  lost?: boolean;
  applied?: boolean;
  times?: number;
};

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
  const apply = (json: any) => {
    const set = birthdayParty(json);
    set.proposals = set.proposals.filter((p: any) => ids.includes(p.id));
    for (const p of set.proposals) if (/^\d+[a-z]$/.test(p.id)) Object.assign(p, { parentId: p.id.slice(0, -1), depth: 1 });
    setup(json);
    for (const change of later) change(json);
  };
  await patch(page, apply);
  const effect = (path: string, b: Record<string, any>): ((json: any) => void) => {
    // Where the bar is, which is no part of the record.
    if (path === "/api/meeting") return () => {};
    if (path === "/api/status-group") {
      const first = next;
      const events = (b["items"] as Array<{ number: number }>).map((i) => ({ n: i.number, id: String(next++) }));
      return (json) => {
        const ids = events.map((e) => number(json, e.n).id);
        for (const e of events) {
          const p = number(json, e.n);
          const { status, date, note, consensus, withoutObjection, tally } = b;
          Object.assign(p, { locked: true, status });
          p.statusHistory.push({
            ...{ id: e.id, status, date, by, note, consensus, withoutObjection, tally, boundRev: p.revision },
            together: { group: String(first), with: ids.filter((x: string) => x !== p.id) },
          });
        }
      };
    }
    if (path === "/api/status-group/undo")
      return (json) => {
        for (const p of birthdayParty(json).proposals) {
          const e = p.statusHistory.find((x: any) => x.together?.group === String(b["group"]));
          if (!e) continue;
          p.status = "discussing";
          p.statusHistory.push({ id: String(next++), status: e.status, reconsiders: e.id, date: b["date"], note: "Recorded in error", by });
        }
      };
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
    if (path.endsWith("/correction"))
      return (json) => {
        const e = number(json, n).statusHistory.find((x: any) => x.id === String(b["corrects"]));
        (e.corrections ??= []).push({ id, tally: b["tally"], reason: b["reason"], source: b["source"], by, date: b["date"] });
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
    if (path !== "/api/meeting") sent.push({ path, body });
    if (gate) await gate;
    const refusal = refusals.find((r) => (r.times ?? 1) > 0 && r.path.test(path));
    if (refusal) refusal.times = (refusal.times ?? 1) - 1;
    if (!refusal || refusal.applied) later.push(effect(path, body));
    if (refusal?.lost) return route.abort();
    if (refusal)
      return route.fulfill({
        status: refusal.status ?? 409,
        json: { error: refusal.error, ...(refusal.problems && { problems: refusal.problems }) },
      });
    return route.fulfill({ status: 201, json: { ok: true, id: "A", number: 99, revision: 1, dataVersion: 2 } });
  });
  return {
    sent,
    paths: () => sent.map((s) => s.path.replace("/api/", "")),
    /** What someone else does meanwhile: seen at the next read. */
    also: (change: (json: any) => void) => later.push(change),
    /** The page follows this record by itself, as it does the Worker's: it never polls a static fixture. */
    live: async () => {
      // Read once and first: a poll still under way when the test ends would otherwise read after its page is gone.
      const text = await (await page.request.get("/data/snapshot.json")).text();
      await page.route("**/api/snapshot", (route) => {
        const json = JSON.parse(text);
        apply(json);
        return route.fulfill({ json });
      });
    },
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
/** The button that goes on, by the item it names. */
const onward = (page: Page) => bar(page).getByRole("button", { name: /^Next: #/ });
const next = async (page: Page) => {
  const to = (await onward(page).textContent())!.trim().replace("Next: ", "");
  await onward(page).click();
  await expect(what(page).locator(".id")).toHaveText(to);
};
/** A meeting begun, with nothing before the committee yet. */
const begin = async (page: Page) => {
  await signIn(page, CHAIR);
  await toText(page);
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(bar(page)).toBeVisible();
};
/** A meeting begun and its first item taken up. */
const start = async (page: Page) => {
  await begin(page);
  await next(page);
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
    await begin(page);
    await expect(page.getByText("Meeting in progress.", { exact: true })).toBeVisible();
    await expect(page.getByRole("group", { name: "What to show" })).toHaveCount(0);
    // Nothing is before the committee until the chair goes to an item.
    await expect(what(page)).toHaveText("5 left to decide.");
    await expect(what(page)).toBeFocused();
    await expect(onward(page)).toHaveClass(/is-primary/);
    await next(page);
    await expect(counter(page)).toHaveText("5 left · 0 decided");
    await expect(what(page)).toContainText("amendment to #1");
    await expect(what(page)).toBeFocused();
    await expect(onward(page)).not.toHaveClass(/is-primary/);

    // An adopted amendment waits for the chair to go on, and is folded then.
    await decide(page, "Adopted", "Without objection");
    await expect(bar(page)).toContainText("Last recorded: #1a, Adopted.");
    await expect(counter(page)).toHaveText("4 left · 1 decided");
    expect(world.paths()).toEqual(["status"]);
    await next(page);
    await expect(what(page)).not.toContainText("amendment");
    expect(world.paths()).toEqual(["status", "proposal/2/fold"]);
    await expect(bar(page)).not.toContainText("Last recorded");

    // A slip is taken back, and decided again.
    await decide(page, "Not recommended");
    // The bar stays on what was decided, and going on is the next step.
    await expect(counter(page)).toHaveText("3 left · 2 decided");
    await expect(what(page).locator(".id")).toHaveText("#1");
    await expect(onward(page)).toHaveText("Next: #2");
    await expect(onward(page)).toHaveClass(/is-primary/);
    await press(page, "Undo");
    await expect(counter(page)).toHaveText("4 left · 1 decided");
    await expect(what(page)).toContainText("#1");
    await expect(bar(page).getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
    // A changed paragraph is typed on in place.
    await note(page, "1").getByRole("button", { name: "Change the wording" }).click();
    const field = page.getByRole("textbox", { name: "Wording of this paragraph" });
    await field.fill(`${await field.inputValue()} Settled in the room.`);
    await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Record as agreed wording" }).click();
    await expect(field).toHaveCount(0);
    await expect(counter(page)).toHaveText("4 left · 1 decided");
    await press(page, "Recommended");
    await bar(page).getByLabel("Yes", { exact: true }).fill("7");
    await bar(page).getByLabel("No", { exact: true }).fill("2");
    await bar(page).getByLabel("Abstain", { exact: true }).fill("0");
    await press(page, "Record count");

    // Agreed wording keeps the item, which is then decided. Added words take a click and are typed on in their paragraph.
    await expect(counter(page)).toHaveText("3 left · 2 decided");
    await next(page);
    await page.locator(".doc ins[data-owners='2']").first().click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(/one-fourth of its members\. The Secretary shall send/);
    await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Discard" }).click();
    await note(page, "2").getByRole("button", { name: "Change the wording" }).click();
    await field.fill(`${await field.inputValue()} Agreed at the table.`);
    await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Record as agreed wording" }).click();
    await expect(field).toHaveCount(0);
    await expect(counter(page)).toHaveText("3 left · 2 decided");
    await decide(page, "Recommended");

    await expect(counter(page)).toHaveText("2 left · 3 decided");
    await next(page);
    await press(page, "Hold over");
    await bar(page).getByLabel(/until/i).fill("2099-01-14");
    await bar(page).getByRole("textbox", { name: /why/i }).fill("Waiting for the treasurer.");
    await bar(page).getByRole("button", { name: "Hold over", exact: true }).last().click();
    // So does a hold-over.
    await expect(counter(page)).toHaveText("1 left · 3 decided");
    await expect(what(page).locator(".id")).toHaveText("#3");
    await next(page);
    await decide(page, "Not recommended");

    await expect(bar(page)).toContainText("Nothing is left to decide. 1 held over.");
    await expect(what(page).locator(".id")).toHaveText("#5");
    await expect(onward(page)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await press(page, "End meeting");
    await expect(bar(page)).toHaveCount(0);
    await expect(minutes(page).getByRole("heading")).toBeFocused();
    const lines = await minutes(page).getByRole("listitem").allTextContents();
    expect(lines.map((l) => l.replace(/^(#\S+) .*?: (?=Adopted|Recommended|Not rec|wording|held|was )/, "$1 "))).toEqual([
      "#1a Adopted, without objection; folded into #1",
      // One line for each item: in the order it happened, ending on what stands.
      expect.stringMatching(
        /^#1 was Not recommended, .*, reopened \(Recorded in error\); wording agreed, adds “Settled in the room\.”; Recommended, .*7.*2.*0.*$/,
      ),
      "#2 wording agreed, adds “Agreed at the table.”; Recommended, by consensus",
      "#3 held over until 14 Jan 2099 (Waiting for the treasurer)",
      "#5 Not recommended, by consensus",
    ]);

    // Every write carries the day (here the browser's: no time zone is set): without one the Worker takes the UTC day.
    const day = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
    expect(world.sent.filter((s) => s.path.endsWith("/agree")).map((s) => s.body["date"])).toEqual([day, day]);

    await page.reload();
    await expect(minutes(page).getByRole("listitem")).toHaveCount(5);
    await expect(page.getByRole("button", { name: "Start meeting" })).toBeVisible();
    // Not copied since the reload, so Dismiss asks first.
    await minutes(page).getByRole("button", { name: "Dismiss" }).click();
    await expect(minutes(page)).toContainText("Close the minutes without copying them?");
    await minutes(page).getByRole("button", { name: "Go back" }).click();
    await expect(minutes(page).getByRole("listitem")).toHaveCount(5);
    await minutes(page).getByRole("button", { name: "Dismiss" }).click();
    await minutes(page).getByRole("button", { name: "Close the minutes" }).click();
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
  await next(page);
  await expect(what(page)).toContainText("#2");
  await page.reload();
  await expect(counter(page)).toHaveText("3 left · 0 decided");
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

test("an item that comes up meanwhile joins without moving the chair", async ({ page }) => {
  let joined = false;
  const world = await record(page, ["1", "2", "3"], (json) => {
    if (!joined) birthdayParty(json).proposals = birthdayParty(json).proposals.filter((p: any) => p.id !== "2");
  });
  await start(page);
  await expect(counter(page)).toHaveText("2 left · 0 decided");
  joined = true;
  await decide(page, "Recommended");
  await expect(counter(page)).toHaveText("2 left · 1 decided");
  await expect(onward(page)).toHaveText("Next: #3"); // the one that came up is at the end
  expect(world.sent).toHaveLength(1);
});

test("a running meeting takes the chair's new order at once, and stays on its item", async ({ page }) => {
  let order: string[] | undefined;
  await record(page, ["1", "2", "3", "5"], (json) => {
    if (!order) return;
    birthdayParty(json).config.agenda_order = order;
    json.revision += 10; // as every write raises it: an order from a record no newer is not taken
  });
  await start(page);
  await decide(page, "Recommended");
  await next(page);
  await expect(onward(page)).toHaveText("Next: #3");
  // Saved in another tab: this page has it with the next read of the record.
  order = ["5", "2", "3"];
  await decide(page, "Recommended");
  await expect(onward(page)).toHaveText("Next: #5");
  await expect(what(page).locator(".id")).toHaveText("#2");
  await agenda(page).click();
  await expect(bar(page).getByRole("listitem").locator("button > span:first-child")).toHaveText([/^#1 /, /^#2 /, /^#5 /, /^#3 /]);
});

const box = (page: Page, id: string) => bar(page).getByRole("checkbox", { name: `Take #${id} together with others`, exact: true });
const tick = async (page: Page, ...ids: string[]) => {
  if ((await agenda(page).textContent())!.trim() === "List of items") await agenda(page).click();
  for (const id of ids) await box(page, id).check();
};
const ofSeveral = (page: Page) => bar(page).getByRole("group", { name: "Decision on the ticked items" });

test("several ticked in the list are recorded as one result, and one Undo takes it back from all", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2", "3", "6"]);
  await begin(page);
  await agenda(page).click();
  // An amendment, and the proposal that waits for it, are taken one at a time.
  for (const id of ["1", "1a"]) await expect(box(page, id)).toHaveCount(0);
  await tick(page, "2");
  await expect(ofSeveral(page)).toHaveCount(0);
  await tick(page, "3", "6");
  await expect(ofSeveral(page)).toContainText("Record for 3 items:");
  await expect(bar(page).getByRole("status").filter({ hasText: "ticked" })).toHaveText("3 items ticked. Their results are under the list.");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  await expect(bar(page).getByRole("listitem")).toHaveCount(0);
  await expect(ofSeveral(page)).toContainText("#2, #3, #6: Recommended. How did the committee decide?");
  await ofSeveral(page).getByRole("button", { name: "Without objection" }).click();
  await expect(bar(page)).toContainText("Last recorded: #2, #3, #6, Recommended.");
  // Ticking is the chair's choice, so with nothing in the bar it stands on the first of them.
  await expect(what(page).locator(".id")).toHaveText("#2");
  await expect(counter(page)).toHaveText("2 left · 3 decided");
  expect(world.sent).toHaveLength(1);
  expect(world.sent[0]!.body).toMatchObject({ status: "recommended", withoutObjection: true, items: [{}, {}, {}] });
  await press(page, "Undo");
  await expect(counter(page)).toHaveText("5 left · 0 decided");
  await expect(bar(page)).not.toContainText("Last recorded");
  expect(world.paths()).toEqual(["status-group", "status-group/undo"]);
  expect(world.sent[1]!.body).toMatchObject({ group: 100 });
});

test("the bar stays on its item when that was not among those ticked, and the minutes say what was taken together", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  await start(page);
  await tick(page, "2", "3");
  await ofSeveral(page).getByRole("button", { name: "Not recommended", exact: true }).click();
  await ofSeveral(page).getByLabel("Reason").fill("Not this year.");
  await ofSeveral(page).getByLabel("Yes", { exact: true }).fill("1");
  await ofSeveral(page).getByLabel("No", { exact: true }).fill("6");
  await ofSeveral(page).getByRole("button", { name: "Record count" }).click();
  await expect(bar(page)).toContainText("Last recorded: #2, #3, Not recommended.");
  await expect(what(page).locator(".id")).toHaveText("#1");
  expect(world.sent[0]!.body).toMatchObject({ note: "Not this year.", tally: { yes: 1, no: 6, abstain: 0 } });
  await press(page, "End meeting");
  await expect(minutes(page).getByRole("listitem")).toHaveText([
    /^#2 .*: Not recommended, .*1.*6.*0.* \(taken together with #3\)$/,
    /^#3 .*: Not recommended, .*1.*6.*0.* \(taken together with #2\)$/,
  ]);
});

test("all of several decided meanwhile: nothing is recorded, and they are named", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  world.refuse({ path: /status-group$/, error: "group-changed", problems: ["2", "3"] });
  await begin(page);
  await tick(page, "2", "3");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  for (const [id, event] of [
    ["2", "90"],
    ["3", "91"],
  ] as const)
    world.also((json) => adoptedAgainst(json, id, "recommended", event));
  await ofSeveral(page).getByRole("button", { name: "By consensus" }).click();
  await expect(page.locator(".toast")).toHaveText("Nothing was recorded: #2, #3 changed since the list was read.");
  await expect(counter(page)).toHaveText("1 left · 2 decided");
  // The step they were in is gone: the keyboard is on the list's button, not lost.
  await expect(agenda(page)).toBeFocused();
});

test("one of several changed meanwhile: nothing is recorded, and it is named", async ({ page }) => {
  const world = await record(page, ["1", "2", "3", "6"]);
  world.refuse({ path: /status-group$/, error: "group-changed", problems: ["3"] });
  await begin(page);
  await tick(page, "2", "3", "6");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  world.also((json) => adoptedAgainst(json, "3", "recommended", "90"));
  await ofSeveral(page).getByRole("button", { name: "By consensus" }).click();
  await expect(ofSeveral(page).getByRole("alert")).toHaveText("Nothing was recorded: #3 changed since the list was read.");
  // The form is about the two that are left, and says so.
  await expect(ofSeveral(page)).toContainText("#2, #6: Recommended.");
  await ofSeveral(page).getByRole("button", { name: "By consensus" }).click();
  await expect(bar(page)).toContainText("Last recorded: #2, #6, Recommended.");
  expect(world.sent).toHaveLength(2);
});

test("a result for several that never reached the record is asked for again, and a lost Undo is settled", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  world.refuse({ path: /status-group$/, lost: true });
  await begin(page);
  await tick(page, "2", "3");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  await ofSeveral(page).getByRole("button", { name: "By consensus" }).click();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(ofSeveral(page).getByRole("button", { name: "By consensus" })).toBeEnabled();
  await expect(bar(page)).not.toContainText("Last recorded");
  await ofSeveral(page).getByRole("button", { name: "By consensus" }).click();
  await expect(bar(page)).toContainText("Last recorded: #2, #3, Recommended.");
  world.refuse({ path: /status-group\/undo$/, lost: true, applied: true });
  await press(page, "Undo");
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(counter(page)).toHaveText("3 left · 0 decided");
  await expect(bar(page)).not.toContainText("Last recorded");
  expect(world.paths()).toEqual(["status-group", "status-group", "status-group/undo"]);
});

test("words typed on the bar's item are kept under the list, which closes over them, and one result for several does not drop them", async ({
  page,
}) => {
  const world = await record(page, ["1", "2", "3"]);
  await start(page);
  await press(page, "Hold over");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  await agenda(page).click();
  await press(page, "Close the list");
  await expect(bar(page).getByLabel("Why?")).toHaveValue("waiting for counsel");
  await tick(page, "1", "2");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  await ofSeveral(page).getByRole("button", { name: "By consensus" }).click();
  await expect(page.locator(".toast")).toContainText("Close the list, and record what you typed on #1, or press Back, first.");
  expect(world.sent).toEqual([]);
});

test("a meeting started on no item tells the committee nothing, so another chair's line stands", async ({ page }) => {
  const told: unknown[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/meeting") && r.method() === "POST") told.push((r.postDataJSON() as { item: unknown }).item);
  });
  const world = await record(page, ["1", "2"]);
  await world.live();
  await begin(page);
  await page.reload();
  await expect(bar(page)).toBeVisible();
  await page.waitForTimeout(1500); // longer than the second the bar waits before it sends
  expect(told).toEqual([]);
  await next(page);
  await expect.poll(() => told).toEqual(["1"]);
});

test("a result for several with no answer is settled by checking the record", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  world.refuse({ path: /status-group$/, lost: true, applied: true });
  await begin(page);
  await tick(page, "2", "3");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  await ofSeveral(page).getByRole("button", { name: "By consensus" }).click();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page)).toContainText("Last recorded: #2, #3, Recommended.");
  await expect(what(page).locator(".id")).toHaveText("#2");
  expect(world.sent).toHaveLength(1);
});

test("two that cannot both be in the text are named before one result is recorded for them", async ({ page }) => {
  const world = await record(page, ["5", "5-alt"]);
  await begin(page);
  await tick(page, "5", "5-alt");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  await expect(ofSeveral(page)).toContainText("#5 and #5-alt change the same words.");
  await expect(ofSeveral(page).getByRole("button", { name: "Without objection" })).toHaveCount(0);
  await ofSeveral(page).getByRole("button", { name: "Record anyway" }).click();
  await ofSeveral(page).getByRole("button", { name: "Without objection" }).click();
  await expect(bar(page)).toContainText("Last recorded: #5, #5-alt, Recommended.");
  expect(world.sent).toHaveLength(1);
});

test("a count typed for several is not lost by closing the list", async ({ page }) => {
  await record(page, ["1", "2", "3"]);
  await begin(page);
  await tick(page, "2", "3");
  await ofSeveral(page).getByRole("button", { name: "Recommended", exact: true }).click();
  await ofSeveral(page).getByLabel("Yes", { exact: true }).fill("7");
  await press(page, "Close the list");
  await expect(page.locator(".toast")).toContainText("Record what you typed, or press Back, first.");
  await expect(ofSeveral(page).getByLabel("Yes", { exact: true })).toHaveValue("7");
  await ofSeveral(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(box(page, "2")).toBeChecked();
  await press(page, "Close the list");
  await agenda(page).click();
  await expect(box(page, "2")).not.toBeChecked();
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
  await page.getByRole("button", { name: "Discard wording" }).click();
  await page.getByRole("button", { name: "Start meeting" }).click();
  await next(page);
  await decide(page, "Recommended");
  await next(page);
  await expect(what(page)).toContainText("#2");
  await type();
  await refused(() => onward(page).click());
  for (const name of ["Previous item", "Undo", "End meeting"]) await refused(() => press(page, name));
  await refused(async () => {
    await agenda(page).click();
    await bar(page).getByRole("listitem").nth(2).getByRole("button").click();
  });
  await refused(() => decide(page, "Recommended"));
  await expect(what(page)).toContainText("#2");
  expect(world.sent).toHaveLength(1);
  // Nor does an ended meeting resume over them, and dismissing its list leaves the keyboard on Start meeting.
  await page.getByRole("region", { name: "Your change" }).getByRole("button", { name: "Discard" }).click();
  await page.getByRole("button", { name: "Discard wording" }).click();
  await press(page, "End meeting");
  await type();
  await refused(() => minutes(page).getByRole("button", { name: "Resume meeting" }).click());
  await expect(bar(page)).toHaveCount(0);
  await minutes(page).getByRole("button", { name: "Dismiss" }).click();
  await minutes(page).getByRole("button", { name: "Close the minutes" }).click();
  await expect(page.getByRole("button", { name: "Start meeting" })).toBeFocused();
});

test("the bar stays one row at 1280px", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await record(page, ["1", "2"]);
  await start(page);
  expect((await bar(page).boundingBox())!.height).toBeLessThan(70);
});

test("adopting an amendment and undoing it folds nothing", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  await start(page);
  await decide(page, "Adopted");
  await press(page, "Undo");
  await expect(bar(page).getByRole("button", { name: "Adopted", exact: true })).toBeVisible();
  await next(page);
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
  await onward(page).click();
  await expect(bar(page).getByRole("alert")).toBeVisible();
  await expect(what(page)).toContainText("#1a");
  await expect(bar(page).getByRole("button", { name: "Fold in", exact: true })).toBeVisible();
  await next(page);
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
  await onward(page).click();
  await expect(bar(page).getByRole("alert")).toBeVisible();
  await press(page, "Undo");
  await decide(page, "Adopted");
  await expect(bar(page)).toContainText("Last recorded: #1a, Adopted.");
  await next(page);
  await expect(what(page)).not.toContainText("amendment");
  expect(world.paths()).toEqual(["status", "proposal/2/fold", "status", "status", "proposal/2/fold"]);
});

test("a second press while a result is being sent sends nothing more", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  await start(page);
  const release = world.slow();
  await press(page, "Recommended");
  await bar(page).getByRole("button", { name: "By consensus" }).dblclick();
  for (const button of [onward(page), bar(page).getByRole("button", { name: "End meeting" })]) await expect(button).toBeDisabled();
  release();
  await expect(bar(page)).toContainText("Last recorded: #1, Recommended.");
  expect(world.sent).toHaveLength(1);
});

test("a result with no answer is checked before the chair goes on, and Undo then reaches it", async ({ page }) => {
  const world = await record(page, ["1", "2", "3"]);
  world.refuse({ path: /\/status$/, lost: true, applied: true });
  await start(page);
  await decide(page, "Not recommended");
  await expect(onward(page)).toBeDisabled();
  await expect(what(page)).toContainText("#1");
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page)).toContainText("Last recorded: #1, Not recommended.");
  await expect(onward(page)).toHaveClass(/is-primary/);
  expect(world.sent).toHaveLength(1);
});

test("a lost result on a proposal with a folded amendment is recognised", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"]);
  await start(page);
  await decide(page, "Adopted");
  await next(page);
  await expect(what(page)).not.toContainText("amendment");
  world.refuse({ path: /\/status$/, lost: true, applied: true });
  await decide(page, "Recommended");
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page)).toContainText("Last recorded: #1, Recommended.");
});

test("a lost result that was never recorded is asked for again", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  world.refuse({ path: /\/status$/, lost: true });
  await start(page);
  await decide(page, "Not recommended");
  await expect(onward(page)).toBeDisabled();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(onward(page)).toBeEnabled();
  await expect(what(page)).toContainText("#1");
  await expect(bar(page)).not.toContainText("Last recorded");
});

test("a lost result that someone else recorded otherwise is not taken for this one", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  world.refuse({ path: /\/status$/, lost: true });
  await start(page);
  await decide(page, "Not recommended");
  await expect(onward(page)).toBeDisabled();
  world.also((json) => adoptedAgainst(json, "1", "recommended", "90"));
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(onward(page)).toBeEnabled();
  await expect(what(page)).toContainText("#1");
  await expect(bar(page)).not.toContainText("Last recorded");
});

test("a lost hold-over is settled once the record shows it", async ({ page }) => {
  const world = await record(page, ["1", "2"]);
  world.refuse({ path: /hold-over$/, lost: true, applied: true });
  await start(page);
  await press(page, "Hold over");
  await bar(page).locator('input[type="date"]').fill("2099-01-14");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  await bar(page).locator("form button.btn:not(.is-plain)").click();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(bar(page)).toContainText("Last recorded: #1, held over.");
  await next(page);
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
  await expect(bar(page)).toContainText("Last recorded: #1, held over.");
  // Also from the item after it.
  await next(page);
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
  await expect(onward(page)).toBeDisabled();
  await bar(page).getByRole("button", { name: /check/i }).click();
  await expect(onward(page)).toBeEnabled();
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
  await next(page);
  await expect(what(page)).not.toContainText("amendment");
  expect(world.paths()).toEqual(["status", "proposal/2/fold"]);
});

test("words typed in the bar's form are not lost by going on; an untouched form is", async ({ page }) => {
  await record(page, ["1", "2"]);
  await start(page);
  await press(page, "Hold over");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  for (const button of [onward(page), bar(page).getByRole("button", { name: "End meeting" })]) {
    await button.click();
    await expect(page.locator(".toast")).toContainText("Record what you typed, or press Back, first.");
    await expect(bar(page).getByLabel("Why?")).toHaveValue("waiting for counsel");
  }
  await press(page, "Back");
  await press(page, "Hold over");
  await next(page);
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
  await expect(onward(page)).toBeDisabled();
  release();
  await expect(bar(page)).toContainText("Last recorded: #1, Recommended.");
  await expect(what(page)).toContainText("#2");
});

test("what joins a finished agenda is offered, and an ended meeting resumes as one list", async ({ page }) => {
  const world = await record(page, ["1", "2"], (json) => (proposal(json, "2").state = "withdrawn"));
  await start(page);
  await decide(page, "Recommended");
  await expect(bar(page)).toContainText("Nothing is left to decide.");
  await expect(onward(page)).toHaveCount(0);
  await press(page, "End meeting");
  await expect(minutes(page)).toBeVisible(); // ending reads the record again: #2 comes back only after that
  world.also((json) => (proposal(json, "2").state = "open"));
  await page.reload();
  await minutes(page).getByRole("button", { name: "Resume meeting" }).click();
  await expect(bar(page)).toBeVisible();
  // Where it stopped, with the way on named.
  await expect(what(page)).toContainText("#1");
  await expect(onward(page)).toHaveText("Next: #2");
  await next(page);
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
  await next(page);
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
  await next(page);
  await expect(what(page)).toContainText("#2");
});

test("an amendment to a decided proposal is opened, which reopens it, and then decided", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"], (json) => adoptedAgainst(json, "1", "recommended"));
  await start(page);
  await expect(bar(page)).toContainText("reopens #1");
  await press(page, "Open the vote");
  await decide(page, "Rejected");
  await next(page);
  await expect(what(page)).not.toContainText("amendment");
  await expect(bar(page).getByRole("button", { name: "Recommended", exact: true })).toBeVisible();
  expect(world.sent[0]!.body).toMatchObject({ event: "consider", reopens: [9] });
});

test("a competing recommendation is named before anything is chosen", async ({ page }) => {
  await record(page, ["5", "5-alt"], (json) => adoptedAgainst(json, "5-alt", "recommended"));
  await start(page);
  await expect(what(page)).toContainText("#5");
  await expect(bar(page)).toContainText("Conflicts with #5-alt (Recommended): both change the same place in the text.");
});

test("the current item's own words are drawn where it competes with others", async ({ page }) => {
  await record(page, ["5", "5-alt"]);
  await start(page);
  await expect(what(page)).toContainText("#5");
  const contested = page.locator('.doc .contested[data-owners~="5"]').first();
  await expect(page.locator('.doc p:has(.contested[data-owners~="5"]) ~ .versions-menu').first()).toContainText("2 proposed versions");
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
  await next(page);
  await decide(page, "Not recommended");
  await press(page, "End meeting");
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  await expect(page.locator(".toast")).toContainText("Copied.");
  const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied);
  expect(copied[0]).toMatch(/^For the minutes, \d{1,2} \w{3,4} \d{4}\n/);
  expect(copied[0]!.split("\n").slice(1)).toEqual(await minutes(page).getByRole("listitem").allTextContents());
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
  const contents = page.locator(".sel-btn");
  await expect(contents).toBeVisible();
  const c = (await contents.boundingBox())!;
  expect(c.y + c.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y);
});

test("an item with no place in the text is still decided from the bar", async ({ page }) => {
  await record(page, ["2", "3"], (json) => (proposal(json, "3").edits = {}));
  await start(page);
  await next(page);
  await expect(what(page)).toContainText("#3");
  await expect(page.locator(".text-row.is-now")).toHaveCount(0);
  await decide(page, "Recommended");
  await expect(counter(page)).toHaveText("1 left · 1 decided");
});

for (const [name, viewport] of [
  ["desktop", { width: 1360, height: 900 }],
  ["phone", { width: 360, height: 740 }],
] as const)
  test(`using the bar leaves the text where it is, and typing stays above the bar (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await record(page, ["1", "2", "3"]);
    await start(page);
    await next(page);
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

test("Next names the item it goes to and skips what is settled; Previous walks the whole list", async ({ page }) => {
  await record(page, ["1", "2", "3"]);
  await start(page);
  await next(page);
  await press(page, "Hold over");
  await bar(page).locator('input[type="date"]').fill("2099-01-14");
  await bar(page).getByLabel("Why?").fill("waiting for counsel");
  await bar(page).locator("form button.btn:not(.is-plain)").click();
  await expect(onward(page)).toHaveText("Next: #3");
  await next(page);
  await press(page, "Previous item");
  await expect(what(page)).toContainText("#2");
  await expect(bar(page)).toContainText("Held over until");
  await press(page, "Previous item");
  await expect(what(page)).toContainText("#1");
  await expect(onward(page)).toHaveText("Next: #3");
  await next(page);
  // From the last one it goes back to what was passed over.
  await expect(onward(page)).toHaveText("Next: #1");
  await decide(page, "Recommended");
  await next(page);
  await expect(onward(page)).toHaveCount(0);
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
    const button = onward(page);
    // Its gold from before the first item fades out: what it rests at is read after that.
    const rest = "rgba(0, 0, 0, 0)";
    await expect(button).toHaveCSS("background-color", rest);
    await button.tap();
    await expect(what(page)).toContainText("#2");
    // A real phone leaves :hover on what was tapped; headless Chromium does not, so the pointer is put there.
    await button.hover();
    await expect(button).toHaveCSS("background-color", rest);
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
  await page.getByRole("button", { name: "Discard wording" }).click();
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
  await next(page);
  await expect(what(page)).toContainText("#1");
  await page.evaluate(() => (location.hash = "#/birthday-party/p/2"));
  await back.click();
  await expect(what(page)).toContainText("#1");
});

/** Two meetings in a row: the first ends with one result on its list for the minutes. */
const endedWithAResult = async (page: Page) => {
  await record(page, ["1", "2"]);
  await start(page);
  await decide(page, "Recommended");
  await press(page, "End meeting");
  await expect(minutes(page)).toContainText("1 recorded");
};

test("starting a meeting over a list for the minutes that was not copied asks first", async ({ page }) => {
  await endedWithAResult(page);
  const startButton = page.getByRole("button", { name: "Start meeting", exact: true });
  const ask = page.getByRole("alert").filter({ hasText: "The list for the minutes has not been copied. Starting a meeting clears it." });
  await startButton.click();
  await expect(ask).toBeFocused();
  await expect(bar(page)).toHaveCount(0);
  await ask.getByRole("button", { name: "Go back" }).click();
  await expect(ask).toHaveCount(0);
  await expect(minutes(page)).toContainText("1 recorded");
  await expect(startButton).toBeFocused();
  await startButton.click();
  await ask.getByRole("button", { name: "Start the meeting" }).click();
  await expect(bar(page)).toBeVisible();
  await expect(minutes(page)).toHaveCount(0);
});

test("a copied list for the minutes gives way to the next meeting without a question", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await endedWithAResult(page);
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  await expect(page.locator(".toast")).toContainText("Copied.");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(bar(page)).toBeVisible();
  await expect(minutes(page)).toHaveCount(0);
});

/** The list copied, then the report read from it and left again: the question is not asked of a list already copied. */
test("a list copied before the report was read starts the next meeting without a question", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await endedWithAResult(page);
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  await expect(page.locator(".toast")).toContainText("Copied.");
  await minutes(page).getByRole("link", { name: "Open the report" }).click();
  await expect(minutes(page)).toHaveCount(0);
  await page.goBack();
  await expect(minutes(page)).toContainText("1 recorded");
  await page.getByRole("button", { name: "Start meeting", exact: true }).click();
  await expect(bar(page)).toBeVisible();
});

test("the question about an uncopied list goes when the list is copied, and when the meeting is resumed", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await endedWithAResult(page);
  const startButton = page.getByRole("button", { name: "Start meeting", exact: true });
  const ask = page.getByRole("alert").filter({ hasText: "The list for the minutes has not been copied." });
  await startButton.click();
  await expect(ask).toBeVisible();
  await minutes(page).getByRole("button", { name: "Resume meeting" }).click();
  await press(page, "End meeting");
  await expect(minutes(page)).toContainText("1 recorded");
  await expect(ask).toHaveCount(0);
  await startButton.click();
  await expect(ask).toBeVisible();
  await minutes(page).getByRole("button", { name: "Copy for the minutes" }).click();
  await expect(ask).toHaveCount(0);
});

const CROSSED =
  "This count gives the opposite result to the one recorded. Correcting the count leaves the decision as it is. If the decision is wrong, reopen it.";

/** The chair's correction form on #1, a decision recorded as `tally`, filled with another count. */
async function correcting(page: Page, tally: { yes: number; no: number; abstain: number }, yes: string, no: string) {
  const world = await record(page, ["1"], (json) => {
    adoptedAgainst(json, "1", "not-recommended");
    Object.assign(proposal(json, "1").statusHistory[0], { consensus: undefined, tally });
  });
  await world.live();
  await signIn(page, CHAIR);
  await page.goto("/#/birthday-party/p/1");
  const step = page.locator('.zone [data-step="1"]');
  await step.getByRole("button", { name: "Correct the record", exact: true }).click();
  await step.getByLabel(/^Yes\b/).fill(yes);
  await step.getByLabel(/^No\b/).fill(no);
  await step.getByLabel("Why?").fill("Miscopied.");
  await step.getByLabel("Where the right count is recorded").fill("The minutes.");
  return { world, step };
}

test("a corrected count onto the other side is sent only by its own button", async ({ page }) => {
  const { world, step } = await correcting(page, { yes: 2, no: 2, abstain: 1 }, "3", "2");
  const source = step.getByLabel("Where the right count is recorded");
  const warning = step.getByRole("alert");
  // Enter twice in a field: the first shows the warning and takes the keyboard off the field, so the second sends nothing.
  await source.press("Enter");
  await expect(warning).toHaveText(CROSSED);
  await expect(warning).toBeFocused();
  await page.keyboard.press("Enter");
  await source.press("Enter");
  const reopen = step.getByRole("button", { name: "Reopen", exact: true });
  await expect(reopen).toBeVisible();
  // Reopen is after Back, not where Back would be expected.
  const back = (await step.getByRole("button", { name: "Back", exact: true }).boundingBox())!;
  const there = (await reopen.boundingBox())!;
  // Later in reading order: a row below, or further along the same row.
  expect(there.y >= back.y + back.height || (there.y === back.y && there.x >= back.x + back.width)).toBe(true);
  // The second click of a double-click lands on the button that was not there for the first.
  await step.getByRole("button", { name: "Correct the count anyway" }).dispatchEvent("click", { detail: 2 });
  // Nothing to wait for when nothing is sent: give a late send its time.
  await page.waitForTimeout(500);
  expect(world.sent).toEqual([]);
  // Another count asks afresh.
  await step.getByLabel(/^Yes\b/).fill("4");
  await expect(warning).toHaveCount(0);
  await step.getByRole("button", { name: "Save the correction" }).click();
  await expect(warning).toBeFocused();
  await page.waitForTimeout(500);
  expect(world.sent).toEqual([]);
  await step.getByRole("button", { name: "Correct the count anyway" }).click();
  await expect.poll(() => world.paths()).toEqual(["proposal/1/correction"]);
  await expect(page.getByText("Count on #1 corrected. The decision is unchanged.")).toBeVisible();
  // A correction of the correction is measured from what stands now.
  await step.getByRole("button", { name: "Correct the record", exact: true }).click();
  await step.getByLabel(/^Yes\b/).fill("1");
  await step.getByLabel("Why?").fill("Miscopied again.");
  await step.getByLabel("Where the right count is recorded").fill("The minutes.");
  await step.getByRole("button", { name: "Save the correction" }).click();
  await expect(warning).toHaveText(CROSSED);
  expect(world.sent).toHaveLength(1);
});

test("a corrected count on the same side is sent at once", async ({ page }) => {
  const { world, step } = await correcting(page, { yes: 5, no: 2, abstain: 0 }, "6", "1");
  await step.getByRole("button", { name: "Save the correction" }).click();
  await expect.poll(() => world.paths()).toEqual(["proposal/1/correction"]);
  await expect(page.getByText("Count on #1 corrected. The decision is unchanged.")).toBeVisible();
});

test("Reopen from the warning carries the reason over", async ({ page }) => {
  const { step } = await correcting(page, { yes: 2, no: 2, abstain: 1 }, "3", "2");
  await step.getByRole("button", { name: "Save the correction" }).click();
  await step.getByRole("button", { name: "Reopen", exact: true }).click();
  await expect(step.getByLabel("Why reopen it?")).toHaveValue("Miscopied.");
});

/** A correction someone else records, onto `yes` to `no`. */
const theirs = (json: any, yes: number, no: number) => {
  json.revision += 1; // a background read takes only a newer revision
  (proposal(json, "1").statusHistory[0].corrections ??= []).push({
    id: "900",
    tally: { yes, no, abstain: 0 },
    reason: "Recount.",
    source: "Ballots.",
    by: "Chair",
    date: "2026-12-26",
  });
};

test("a record that moves under the warning takes it down and leaves the keyboard in the form", async ({ page }) => {
  const { world, step } = await correcting(page, { yes: 2, no: 2, abstain: 1 }, "3", "2");
  await step.getByRole("button", { name: "Save the correction" }).click();
  await expect(step.getByRole("alert")).toBeFocused();
  world.also((json) => theirs(json, 4, 1));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(step.getByRole("alert").filter({ hasText: CROSSED })).toHaveCount(0);
  await expect(step.getByLabel(/^Yes\b/)).toBeFocused();
});

test("a correction refused because another came first is measured again from the count that now stands", async ({ page }) => {
  const { world, step } = await correcting(page, { yes: 2, no: 2, abstain: 1 }, "3", "2");
  world.refuse({ path: /correction$/, error: "stale-correction" });
  const answer = world.slow();
  await step.getByRole("button", { name: "Save the correction" }).click();
  await step.getByRole("button", { name: "Correct the count anyway" }).click();
  await expect.poll(() => world.sent.length).toBe(1);
  // Theirs lands while this one is on its way, onto the side this one was typed for.
  world.also((json) => theirs(json, 4, 1));
  answer();
  await expect(page.getByText("Someone recorded a change first.")).toBeVisible();
  await expect(step.getByRole("button", { name: "Correct the count anyway" })).toHaveCount(0);
  await step.getByRole("button", { name: "Save the correction" }).click();
  await expect.poll(() => world.sent.length).toBe(2);
  expect(world.sent[1]!.body["expected"]).toBe(900);
});

for (const [name, refusal, says] of [
  ["with no answer", { error: "lost", lost: true }, (page: Page) => page.getByRole("button", { name: "Check the record" })],
] as const)
  test(`a correction onto the other side ${name} is not sent again by itself`, async ({ page }) => {
    const { world, step } = await correcting(page, { yes: 2, no: 2, abstain: 1 }, "3", "2");
    world.refuse({ path: /correction$/, ...refusal });
    await step.getByRole("button", { name: "Save the correction" }).click();
    await step.getByRole("button", { name: "Correct the count anyway" }).click();
    await expect(says(page)).toBeVisible();
    await expect(page.getByText("Count on #1 corrected.")).toHaveCount(0);
    expect(world.sent).toHaveLength(1);
  });

for (const [name, viewport] of [
  ["desktop", { width: 1360, height: 900 }],
  ["phone", { width: 360, height: 740 }],
] as const)
  test(`Fold in and Reopen are not where Open the vote was when a result arrives (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const world = await record(page, ["1", "1a"]);
    await world.live();
    await signIn(page, CHAIR);
    await page.goto("/#/birthday-party/p/1a");
    const step = page.locator('.zone [data-step="1a"]');
    const was = (await step.getByRole("button", { name: "Open the vote", exact: true }).boundingBox())!;
    // The result arrives under the chair's pointer, with no reload.
    world.also((json) => {
      json.revision += 1; // a background read takes only a newer revision
      adoptedAgainst(json, "1a", "adopted");
      Object.assign(proposal(json, "1a").statusHistory[0], { consensus: undefined, tally: { yes: 5, no: 2, abstain: 0 } });
    });
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(step.getByRole("button", { name: "Correct the record", exact: true })).toBeVisible();
    const [fold, reopen] = await Promise.all(
      ["Fold in", "Reopen"].map(async (written) => (await step.getByRole("button", { name: written, exact: true }).boundingBox())!),
    );
    // Both clear of the place pressed, and still side by side.
    for (const now of [fold!, reopen!]) expect(now.x).toBeGreaterThanOrEqual(was.x + was.width);
    expect(reopen!.y).toBe(fold!.y);
  });

test("an adopted amendment with one still undecided below it is not folded, and both steps name that one", async ({ page }) => {
  const world = await record(page, ["1", "1a", "1b", "2"], (json) => {
    Object.assign(proposal(json, "1b"), { parentId: "1a", depth: 2 });
    adoptedAgainst(json, "1a", "adopted");
  });
  await start(page);
  // Decided already, so the list goes there and Next does not.
  await expect(onward(page)).toHaveText("Next: #1");
  await agenda(page).click();
  await bar(page).getByRole("listitem").nth(1).getByRole("button").click();
  await expect(what(page)).toContainText("#1a");
  await expect(bar(page)).toContainText("Decide #1b first: it changes this proposal.");
  await expect(bar(page).getByRole("button", { name: "Fold in", exact: true })).toHaveCount(0);
  await expect(bar(page).getByRole("button", { name: "Reopen", exact: true })).toBeVisible();
  await next(page);
  await expect(what(page)).not.toContainText("amendment");
  await expect(bar(page)).toContainText("Decide #1b first: it changes #1a.");
  await expect(bar(page).getByRole("button", { name: "Fold in", exact: true })).toHaveCount(0);
  expect(world.paths()).toEqual([]);
});

const noLongerFits = (json: any) => (proposal(json, "1a").behind = { onto: "1", result: "conflict", written: {} });

test("an amendment that no longer fits is not offered for adoption in the bar, which links to its page", async ({ page }) => {
  await record(page, ["1", "1a", "2"], noLongerFits);
  await start(page);
  await expect(bar(page)).toContainText("It no longer fits #1 as #1 now reads, so it can’t be adopted as written.");
  await expect(bar(page).getByRole("button", { name: "Rejected", exact: true })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "Adopted", exact: true })).toHaveCount(0);
  await expect(bar(page).getByRole("link", { name: "Open #1a", exact: true })).toHaveAttribute("href", "#/birthday-party/p/1a");
});

test("adopted already, one that no longer fits is reopened from the proposal's step, not folded", async ({ page }) => {
  const world = await record(page, ["1", "1a", "2"], (json) => {
    noLongerFits(json);
    adoptedAgainst(json, "1a", "adopted");
  });
  await start(page);
  await expect(bar(page)).toContainText("#1a is adopted but no longer fits #1 as #1 now reads. Reopen it first.");
  await expect(bar(page).getByRole("button", { name: "Fold in", exact: true })).toHaveCount(0);
  await press(page, "Go to #1a");
  await expect(what(page)).toContainText("#1a");
  await expect(bar(page)).toContainText("This was decided on the earlier text.");
  await expect(bar(page).getByRole("button", { name: "Reopen", exact: true })).toBeVisible();
  await expect(bar(page).getByRole("button", { name: "Fold in", exact: true })).toHaveCount(0);
  // It was decided before the meeting, so it joins the agenda here, before what it amends, and a reload keeps the place.
  await agenda(page).click();
  await expect(bar(page).getByRole("listitem").first().getByRole("button")).toHaveAttribute("aria-current", "true");
  await page.reload();
  await expect(what(page)).toContainText("#1a");
  await next(page);
  await expect(what(page)).not.toContainText("amendment");
  expect(world.paths()).toEqual([]);
});

test.describe("newly changed wording, in the bar", () => {
  test.use({ timezoneId: "Europe/London" });

  test("the chair reads when the item's wording changed, and hears a change while it is up", async ({ page }) => {
    // 9 December in Los Angeles, the instance's zone; the 10th on the chair's own clock.
    await page.clock.setFixedTime(new Date("2026-12-10T03:40:00Z"));
    const world = await record(page, ["1", "2"], (json) => {
      json.organization = { ...json.organization, timeZone: "America/Los_Angeles" };
      proposal(json, "2").rewordedAt = "2026-12-09T20:00:00Z";
    });
    await world.live();
    await signIn(page, CHAIR);
    await page.route("**/api/passage-ideas/activity?*", (route) =>
      route.fulfill({ json: { items: [{ number: 1, suggestionId: "s1", open: true }], ownComments: [] } }),
    );
    // The Text reads the record again once this read of the comments says it has moved.
    await page.route(
      (url) => url.pathname === "/api/passage-ideas" && url.searchParams.has("doc"),
      (route) => route.fulfill({ json: { dataVersion: 100, ideas: [] } }),
    );
    await toText(page);
    await page.getByRole("button", { name: "Start meeting", exact: true }).click();
    await next(page);
    const line = bar(page).locator(".state", { hasText: "not answered" });
    const heard = bar(page).locator("p.visually-hidden[role=status]");
    await expect(line).toHaveText("1 suggestion on this is not answered.");
    await expect(heard).toHaveText("");
    // Saved elsewhere while the item is up: this page has it with the next read of the record.
    let revision = 0;
    const arrive = async (change: (json: any) => void) => {
      const added = ++revision;
      world.also((json) => {
        json.revision += added;
        change(json);
      });
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    };
    await arrive((json) => (proposal(json, "1").rewordedAt = "2026-12-09T19:42:00Z"));
    await expect(line).toHaveText("Wording changed today, 19:42. 1 suggestion on this is not answered.");
    await expect(heard).toHaveText("Wording changed today, 19:42.");
    // Going to another item is no change of wording: its line is there, and nothing is read out.
    await next(page);
    await expect(bar(page).locator(".state", { hasText: "Wording changed" })).toHaveText("Wording changed today, 20:00.");
    await expect(heard).toHaveText("");
    await arrive((json) => (proposal(json, "2").rewordedAt = "2026-12-09T21:15:00Z"));
    await expect(heard).toHaveText("Wording changed today, 21:15.");
    // The day after, the line says so, and the words read out before are not left behind.
    await page.clock.setFixedTime(new Date("2026-12-10T20:00:00Z"));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(bar(page).locator(".state", { hasText: "Wording changed" })).toHaveText("Wording changed yesterday, 21:15.");
    await expect(heard).toHaveText("");
  });
});
