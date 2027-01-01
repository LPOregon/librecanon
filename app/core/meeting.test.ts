import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { stepOf } from "./chairStep";
import {
  agendaOf,
  decidedSince,
  foldPending,
  IN_ERROR,
  inNewOrder,
  isAhead,
  joinItems,
  withItem,
  lastEvent,
  leftToDecide,
  minuteDays,
  minutesDayText,
  minutesOf,
  minutesOn,
  minutesText,
  nextItem,
  orderedTops,
  orderToKeep,
  outsideOn,
  readMeeting,
  reordered,
  textOrder,
  undoable,
  type Meeting,
} from "./meeting";
import { newMeeting } from "../src/meeting";
import { standingState } from "./proposalView";
import type { SetSnapshot, Snapshot, SnapProposal, StateEvent, StatusEntry } from "./snapshot";

const sets = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot).sets;
const base = sets.find((s) => s.id === "birthday-party")!;
const TODAY = "2026-12-25";
const DATE = "2026-12-20";

/** Only the named proposals, patched, so that a whole agenda reads at a glance. */
const only = (patches: Record<string, Partial<SnapProposal>>): SetSnapshot => ({
  ...base,
  proposals: base.proposals.filter((p) => patches[p.id]).map((p) => ({ ...p, ...patches[p.id] })),
});
const of = (set: SetSnapshot, id: string) => set.proposals.find((p) => p.id === id)!;
const entry = (id: string, status: string, over: Partial<StatusEntry> = {}): StatusEntry => ({
  id,
  status,
  date: DATE,
  by: "Secretname",
  ...over,
});
const decided = (id: string, status: string, over: Partial<StatusEntry> = {}): Partial<SnapProposal> => ({
  locked: true,
  status,
  statusHistory: [entry(id, status, over)],
});
const held = (id: string, to: string, note?: string): StateEvent => ({
  id,
  event: "held-over",
  by: "Secretname",
  date: DATE,
  to,
  ...(note && { note }),
});
const agenda = (patches: Record<string, Partial<SnapProposal>>) => agendaOf(only(patches), TODAY);
const at = (over: Partial<Meeting> = {}): Meeting => ({ since: 10, items: [], cur: null, ...over });
const title = (id: string) => `#${id} ${base.proposals.find((p) => p.id === id)!.title}`;

test("a signed minority report on another decision is its signers' and not on the agenda, unless its vote is open", () => {
  const minorityReport = { for: "1", declaredAt: DATE, signers: [{ name: "A" }] };
  expect(agenda({ "2": {}, "3": { minorityReport } })).not.toContain("3");
  expect(agenda({ "2": {}, "3": { minorityReport, locked: true } })).toContain("3");
});

test("what is already in the text it changes is not on the agenda, unless its vote is open", () => {
  const behind = { onto: "adopted", result: "empty" } as const;
  expect(agenda({ "1": {}, "2": { behind } })).toEqual(["1"]);
  expect(agenda({ "1": {}, "2": { behind, locked: true } })).toEqual(["1", "2"]);
});

test("the agenda is in the order of the text, amendments before what they amend, and an item with no place last", () => {
  expect(agenda({ "1": {}, "1a": {}, "2": {} })).toEqual(["1a", "1", "2"]);
  expect(agenda({ "2": {}, "1a": { parentId: "2", depth: 1 }, "1b": { parentId: "1a", depth: 2 }, "1": { edits: {} } })).toEqual([
    "1b",
    "1a",
    "2",
    "1",
  ]);
  expect(agenda({ "3": { edits: {} }, "2": { edits: {} } })).toEqual(["2", "3"]);
});

test("the documents come in the set's order", () => {
  const lp = sets.find((s) => s.id === "lp-national")!;
  const ids = agendaOf(lp, TODAY);
  expect(ids.slice(0, 2).sort()).toEqual(["4", "8"]);
  expect(ids.indexOf("4")).toBeLessThan(ids.indexOf("1"));
});

test("an item held over past today is left out, unless its vote is open or it amends an amendment", () => {
  expect(agenda({ "1": { stateHistory: [held("1", "2099-01-14")] }, "2": { stateHistory: [held("2", TODAY)] } })).toEqual(["2"]);
  expect(agenda({ "1": { locked: true, stateHistory: [held("1", "2099-01-14")] } })).toEqual(["1"]);
  expect(
    agenda({
      "2": {},
      "1a": { parentId: "2", depth: 1 },
      "1b": { parentId: "1a", depth: 2, stateHistory: [held("1", "2099-01-14")] },
    }),
  ).toEqual(["1b", "1a", "2"]);
});

test("a decided proposal is on it only for an amendment, and nothing below one decided against or closed is", () => {
  expect(agenda({ "2": decided("5", "recommended"), "3": {} })).toEqual(["3"]);
  expect(agenda({ "2": decided("5", "recommended"), "1a": { parentId: "2" } })).toEqual(["1a", "2"]);
  expect(agenda({ "2": decided("5", "not-recommended"), "1a": { parentId: "2" } })).toEqual([]);
  expect(agenda({ "2": { state: "withdrawn" }, "1a": { parentId: "2" } })).toEqual([]);
});

test("what comes up during the meeting joins before what it amends, or at the end, and nothing leaves or moves", () => {
  const set = only({ "1": {}, "2": decided("11", "recommended"), "3": {}, "3a": { parentId: "3" } });
  expect(joinItems(set, ["2", "3"], TODAY)).toEqual(["2", "3a", "3", "1"]);
  expect(joinItems(set, ["2", "3a", "3", "1"], TODAY)).toEqual(["2", "3a", "3", "1"]);
  expect(withItem(set, ["2", "3"], "3a")).toEqual(["2", "3a", "3"]);
  expect(withItem(set, ["2", "3a", "3"], "3a")).toEqual(["2", "3a", "3"]);
});

test("the count is of items decided since the meeting began", () => {
  const set = only({ "1": decided("5", "recommended"), "2": decided("11", "recommended"), "3": {} });
  expect(decidedSince(set, at({ items: ["1", "2", "3", "gone"] }))).toBe(1);
});

test("the last event is the highest id of any kind, corrections included or not present", () => {
  const set = only({ "1": decided("5", "recommended"), "2": { stateHistory: [held("12", TODAY)] } });
  expect(lastEvent(set)).toBe(12);
  expect(lastEvent(only({ "1": { statusHistory: [], considerationHistory: [], stateHistory: [] } }))).toBe(0);
});

test("a fold is pending for an adopted amendment that is not part of the proposal yet", () => {
  const pending = (child: Partial<SnapProposal>, parent: Partial<SnapProposal> = {}) =>
    foldPending(only({ "2": parent, "1a": { parentId: "2", ...child } }), "1a");
  expect(pending(decided("11", "adopted"))).toBe(true);
  expect(pending(decided("11", "rejected"))).toBe(false);
  expect(pending({})).toBe(false);
  expect(pending({ ...decided("11", "adopted"), state: "closed" })).toBe(false);
  expect(pending(decided("11", "adopted"), decided("5", "recommended"))).toBe(false);
  expect(foldPending(only({ "2": {} }), "2")).toBe(false);
});

test("going on sends no fold the Worker would refuse", () => {
  const child = { parentId: "2", ...decided("11", "adopted") };
  const under = (b: Partial<SnapProposal>) => foldPending(only({ "2": {}, "1a": child, "1b": { parentId: "1a", ...b } }), "1a");
  expect([under({}), under(decided("12", "adopted")), under(decided("12", "rejected"))]).toEqual([false, false, true]);
  const behind = { onto: "2", result: "conflict" } as const;
  expect(foldPending(only({ "2": {}, "1a": { ...child, behind } }), "1a")).toBe(false);
});

test("Undo reaches the last decision recorded from the bar, while it stands, is not folded and the meeting runs", () => {
  const set = only({ "2": decided("11", "recommended"), "3": decided("12", "recommended") });
  expect(undoable(set, at({ last: 11 }))).toMatchObject({ p: { id: "2" }, label: "Recommended" });
  expect(undoable(set, at())).toBeNull();
  expect(undoable(set, at({ last: 11, until: 12 }))).toBeNull();
  const reopened = only({
    "2": { statusHistory: [entry("11", "recommended"), entry("12", "discussing", { reconsiders: "11", note: IN_ERROR })] },
  });
  expect(undoable(reopened, at({ last: 11 }))).toBeNull();
  // A hold recorded after it is the newest thing said, so the line no longer names the older decision.
  const thenHeld = only({ "2": decided("11", "recommended"), "3": { stateHistory: [held("12", "2099-01-14")] } });
  expect(undoable(thenHeld, at({ last: 11 }))).toBeNull();
  expect(undoable(only({ "2": {}, "1a": { ...decided("11", "adopted"), parentId: "2", state: "closed" } }), at({ last: 11 }))).toBeNull();
});

const tookBack = (id: string, undoes: string): StateEvent => ({ id, event: "hold-undone", by: "Secretname", date: DATE, undoes });

test("Undo reaches a hold-over recorded from the bar while it is the newest thing recorded", () => {
  const hold = only({ "2": { stateHistory: [held("11", "2099-01-14")] }, "3": {} });
  expect(undoable(hold, at({ last: 11 }))).toMatchObject({ p: { id: "2" }, label: "held over", hold: "11" });
  expect(undoable(hold, at({ last: 11, until: 11 }))).toBeNull();
  for (const later of [
    { stateHistory: [held("12", "2099-01-14")] },
    decided("12", "recommended"),
    { considerationHistory: [{ id: "12", action: "agree", revision: 2, date: DATE, by: "Secretname" }] },
  ] as Partial<SnapProposal>[])
    expect(undoable(only({ "2": { stateHistory: [held("11", "2099-01-14")] }, "3": later }), at({ last: 11 }))).toBeNull();
  const undone = only({ "2": { stateHistory: [held("11", "2099-01-14"), tookBack("12", "11")] } });
  expect(undoable(undone, at({ last: 11 }))).toBeNull();
});

test("a hold taken back holds nothing: not off the agenda, not in the minutes, and an earlier one stands again", () => {
  const undone = { "1": { stateHistory: [held("11", "2099-01-14"), tookBack("12", "11")] } };
  expect(agenda(undone)).toEqual(["1"]);
  expect(minutesOf(only(undone), at({ items: ["1"] }))).not.toContain("held over");
  const earlier = only({ "1": { stateHistory: [held("5", TODAY), held("11", "2099-01-14"), tookBack("12", "11")] } });
  expect(standingState(of(earlier, "1")).map((e) => e.id)).toEqual(["5"]);
});

test("the minutes list each decision with its manner, in the order recorded, and no recorder's name", () => {
  const set = only({
    "2": decided("13", "recommended", { tally: { yes: 7, no: 2, abstain: 0 } }),
    "3": decided("11", "not-recommended", { consensus: true }),
    "1": decided("9", "recommended"),
    "1a": {
      ...decided("14", "adopted", { withoutObjection: true }),
      parentId: "2",
      state: "closed",
      stateHistory: [{ id: "15", event: "fold", by: "Secretname", date: DATE }],
    },
    "5": { stateHistory: [held("16", "2099-01-14", "waiting for counsel.")] },
  });
  expect(minutesOf(set, at())).toEqual([
    `${title("3")}: Not recommended, by consensus`,
    `${title("2")}: Recommended, 7 yes, 2 no, 0 abstain`,
    `${title("1a")}: Adopted, without objection; folded into #2`,
    `${title("5")}: held over until 14 Jan 2099 (waiting for counsel)`,
  ]);
  expect(minutesOf(set, at({ until: 13 }))).toHaveLength(2);
  expect(JSON.stringify(minutesOf(set, at()))).not.toContain("Secretname");
});

test("a misclick is a note on the item's line; a real reopening, and one of an earlier decision, is listed with its reason", () => {
  const back = (id: string, of: string, note: string) => entry(id, "discussing", { reconsiders: of, note });
  const slip = only({
    "2": {
      statusHistory: [entry("11", "recommended"), back("12", "11", IN_ERROR), entry("13", "not-recommended", { withoutObjection: true })],
    },
  });
  expect(minutesOf(slip, at())).toEqual([
    `${title("2")}: was Recommended, reopened (Recorded in error); Not recommended, without objection`,
  ]);
  const earlier = only({ "2": { statusHistory: [entry("9", "recommended"), back("12", "9", IN_ERROR)] } });
  expect(minutesOf(earlier, at())).toEqual([`${title("2")}: was Recommended, at an earlier meeting, reopened (Recorded in error)`]);
  // Decided before the meeting, reopened and decided again: the earlier result does not read as coming after what stands.
  const again = only({
    "2": {
      statusHistory: [
        entry("9", "recommended", { withoutObjection: true }),
        back("12", "9", "new facts"),
        entry("13", "not-recommended", { withoutObjection: true }),
      ],
    },
  });
  expect(minutesOf(again, at())).toEqual([
    `${title("2")}: was Recommended, without objection, at an earlier meeting, reopened (new facts); Not recommended, without objection`,
  ]);
  const real = only({ "2": { statusHistory: [entry("11", "recommended", { withoutObjection: true }), back("12", "11", "new facts")] } });
  expect(minutesOf(real, at())).toEqual([`${title("2")}: was Recommended, without objection, reopened (new facts)`]);
});

test("a misclick nothing came after lists nothing", () => {
  const back = entry("12", "discussing", { reconsiders: "11", note: IN_ERROR });
  expect(minutesOf(only({ "2": { statusHistory: [entry("11", "recommended"), back] } }), at())).toEqual([]);
});

test("an item has one line: its standing result, with what was undone or reopened as its note", () => {
  const back = (id: string, of: string, note: string) => entry(id, "discussing", { reconsiders: of, note });
  const set = only({
    "2": {
      statusHistory: [
        entry("11", "recommended", { withoutObjection: true }),
        back("12", "11", IN_ERROR),
        entry("13", "recommended", { consensus: true }),
        back("14", "13", "Miscounted."),
        entry("15", "not-recommended", { withoutObjection: true }),
      ],
    },
  });
  expect(minutesOf(set, at())).toEqual([
    `${title("2")}: was Recommended, without objection, reopened (Recorded in error); was Recommended, by consensus, reopened (Miscounted); Not recommended, without objection`,
  ]);
});

test("the copy for the minutes is headed with the day the meeting was started", () => {
  const set = only({ "2": decided("12", "recommended", { withoutObjection: true }) });
  expect(minutesText(set, at({ day: "2026-12-20" }))).toBe(`For the minutes, 20 Dec 2026\n${title("2")}: Recommended, without objection`);
});

test("a result dated before the meeting, even by one day, does not date its minutes, and midnight does not move them", () => {
  const dated = (id: string, date: string) => entry(id, "recommended", { date });
  const head = (history: ReturnType<typeof dated>[]) =>
    minutesText(only({ "2": { statusHistory: history } }), at({ day: "2026-12-20" })).split("\n")[0];
  expect(head([dated("11", "2026-12-19"), dated("13", "2026-12-20")])).toBe("For the minutes, 20 Dec 2026");
  expect(head([dated("11", "2026-12-20"), dated("13", "2026-12-21")])).toBe("For the minutes, 20 Dec 2026");
  expect(newMeeting(only({}), "2026-12-20").day).toBe("2026-12-20");
});

test("undoing an amendment lists the earlier decision it reopened above, whatever the reason says", () => {
  const set = only({
    "2": { statusHistory: [entry("9", "recommended"), entry("13", "discussing", { reconsiders: "9", note: IN_ERROR })] },
    "1a": {
      parentId: "2",
      statusHistory: [entry("11", "adopted"), entry("12", "pending", { reconsiders: "11", note: IN_ERROR })],
    },
  });
  expect(minutesOf(set, at())).toEqual([`${title("2")}: was Recommended, at an earlier meeting, reopened (Recorded in error)`]);
});

test("a count corrected on an earlier decision and a vote closed without a result are listed with their reasons", () => {
  const fix = (id: string) => ({
    id,
    tally: { yes: 7, no: 2, abstain: 0 },
    reason: "miscounted.",
    source: "the tally sheet",
    by: "Secretname",
    date: DATE,
    recordedAt: `${DATE}T10:00:00Z`,
  });
  const tally = { yes: 6, no: 2, abstain: 0 };
  const set = only({
    "1": decided("9", "recommended", { tally, corrections: [fix("12")] }),
    "2": decided("11", "recommended", { tally, corrections: [fix("13")] }),
    "3": { considerationHistory: [{ id: "14", action: "release", boundRev: 1, by: "Secretname", date: DATE, authorization: "no quorum" }] },
    "5": { state: "withdrawn", stateHistory: [{ id: "15", event: "withdraw", by: "Secretname", date: DATE }] },
  });
  expect(minutesOf(set, at())).toEqual([
    `${title("2")}: Recommended, 7 yes, 2 no, 0 abstain · count corrected`,
    `${title("1")}: count corrected to 7 yes, 2 no, 0 abstain (miscounted)`,
    `${title("3")}: vote closed without a result (no quorum)`,
    `${title("5")}: withdrawn`,
  ]);
});

const gone = (id: string, note?: string): StateEvent => ({ id, event: "withdraw", by: "Secretname", date: DATE, ...(note && { note }) });

test("a withdrawal of the meeting is one line that counts the amendments gone with it; one restored is not listed", () => {
  const cascade = "Withdrawn with its parent, proposal 1";
  const set = only({
    "1": { state: "withdrawn", stateHistory: [gone("11", "no longer needed.")] },
    "1a": { parentId: "1", depth: 1, state: "withdrawn", stateHistory: [gone("12", cascade)] },
    "1b": { parentId: "1a", depth: 2, state: "withdrawn", stateHistory: [gone("13", cascade)] },
    // Withdrawn by itself, and one restored again in the meeting.
    "3": { parentId: "2", depth: 1, state: "withdrawn", stateHistory: [gone("14")] },
    "5": { stateHistory: [gone("15"), { id: "16", event: "restore", by: "Secretname", date: DATE }] },
  });
  expect(minutesOf(set, at())).toEqual([`${title("1")}: withdrawn, with 2 amendments (no longer needed)`, `${title("3")}: withdrawn`]);
  // Before the meeting: nothing.
  expect(minutesOf(set, at({ since: 20 }))).toEqual([]);
});

test("a hold that no longer stands is not listed", () => {
  const twice = only({ "2": { stateHistory: [held("11", "2099-01-14"), held("12", "2099-02-14")] } });
  expect(minutesOf(twice, at())).toEqual([`${title("2")}: held over until 14 Feb 2099`]);
  const settled = only({ "2": { ...decided("12", "recommended", { withoutObjection: true }), stateHistory: [held("11", "2099-01-14")] } });
  expect(minutesOf(settled, at())).toEqual([`${title("2")}: Recommended, without objection`]);
});

test("an agreed wording is listed as whole sentences, now and was, or what it adds or strikes", () => {
  const sha = base.documents[0]!.base.sha;
  const wording = (rev: number, text: string) => ({
    boundRev: rev,
    baseShas: { bylaws: sha },
    blanks: {},
    edits: { bylaws: { baseSha: sha, edits: [[156, 156, ["Kept sentence.", text]] as [number, number, string[]]] } },
  });
  const agree = {
    id: "11",
    action: "agree" as const,
    by: "Secretname",
    date: DATE,
    boundRev: 2,
    wording: wording(2, "Within ten days."),
    fromRev: 1,
    fromWording: wording(1, "Within two weeks."),
  };
  const set = only({ "2": { considerationHistory: [agree] } });
  expect(minutesOf(set, at())).toEqual([`${title("2")}: wording agreed, now “Within ten days.”; was “Within two weeks.”`]);
  expect(minutesOf(set, at({ since: 11 }))).toEqual([]);
  const plain = (rev: number) => ({
    ...wording(rev, ""),
    edits: { bylaws: { baseSha: sha, edits: [[156, 156, ["Kept sentence."]]] as [number, number, string[]][] } },
  });
  const adds = only({ "2": { considerationHistory: [{ ...agree, fromWording: plain(1) }] } });
  expect(minutesOf(adds, at())).toEqual([`${title("2")}: wording agreed, adds “Within ten days.”`]);
  const strikes = only({ "2": { considerationHistory: [{ ...agree, wording: plain(2) }] } });
  expect(minutesOf(strikes, at())).toEqual([`${title("2")}: wording agreed, strikes “Within two weeks.”`]);
  const twice = only({ "2": { considerationHistory: [{ ...agree, wording: wording(2, "Kept sentence."), fromWording: plain(1) }] } });
  expect(minutesOf(twice, at())).toEqual([`${title("2")}: wording agreed, adds “Kept sentence.”`]);
  // Two agreements in one meeting are one part: before the first against after the last.
  const second = { ...agree, id: "13", wording: wording(3, "Within a week."), fromRev: 2, fromWording: wording(2, "Within ten days.") };
  const net = only({ "2": { considerationHistory: [agree, second] } });
  expect(minutesOf(net, at())).toEqual([`${title("2")}: wording agreed, now “Within a week.”; was “Within two weeks.”`]);
  const back = only({ "2": { considerationHistory: [agree, { ...second, wording: wording(3, "Within two weeks.") }] } });
  expect(minutesOf(back, at())).toEqual([`${title("2")}: wording agreed, unchanged in the end`]);
  // The parts stand in the order they happened, so the line ends on what stands.
  const then = only({ "2": { ...decided("15", "recommended", { withoutObjection: true }), considerationHistory: [agree] } });
  expect(minutesOf(then, at())).toEqual([
    `${title("2")}: wording agreed, now “Within ten days.”; was “Within two weeks.”; Recommended, without objection`,
  ]);
});

test("results recorded on the meeting's day outside it are counted, and no others", () => {
  const set = only({
    "1": decided("5", "recommended", { date: TODAY }),
    "2": decided("12", "recommended", { date: TODAY }),
    "3": decided("6", "recommended"),
  });
  expect(outsideOn(set, at({ day: TODAY }))).toBe(1);
  expect(outsideOn(set, at())).toBe(0);
});

test("top-level items the chair put in report order come first, in that order; an amendment stays before what it amends", () => {
  const patches = { "1": {}, "1a": { parentId: "1" }, "2": {}, "3": {} };
  const doc = agendaOf(only(patches), TODAY);
  const set = only(patches);
  const ordered = agendaOf({ ...set, config: { ...set.config, report_order: ["3", "1"] } }, TODAY);
  expect(ordered).toEqual(["3", "1a", "1", ...doc.filter((id) => id === "2")]);
});

test("a kept meeting is read back only by the chair, about this record, and never half-read", () => {
  const set = only({ "1": decided("5", "recommended"), "2": {} });
  const m: Meeting = { since: 5, items: ["1", "2"], cur: "2", last: 5 };
  const read = (v: unknown, role: string | undefined = "chair") => readMeeting(JSON.stringify(v), set, role);
  expect(read(m)).toEqual(m);
  expect(read(m, "member")).toBeNull();
  expect(readMeeting(JSON.stringify(m), set, undefined)).toBeNull();
  expect(readMeeting(null, set, "chair")).toBeNull();
  expect(readMeeting("{nope", set, "chair")).toBeNull();
  for (const bad of [null, 7, [], { ...m, since: "5" }, { ...m, since: 6 }, { ...m, items: "1" }, { ...m, items: [1] }])
    expect(read(bad)).toBeNull();
  expect(read({ ...m, items: ["2", "gone", "2"], cur: "gone", last: "x" })).toEqual({ since: 5, items: ["2"], cur: null });
  expect([
    isAhead(JSON.stringify({ ...m, since: 6 }), set),
    isAhead(JSON.stringify(m), set),
    isAhead("{nope", set),
    isAhead(null, set),
  ]).toEqual([true, false, false, false]);
});

test("in a meeting an item is decided without opening its vote first, unless that reopens a decision above it", () => {
  const kind = (patches: Record<string, Partial<SnapProposal>>, id: string, role = "chair") => {
    const set = only(patches);
    return stepOf(set, of(set, id), role, true).kind;
  };
  expect(kind({ "2": {} }, "2")).toBe("open");
  expect(kind({ "2": {} }, "2", "member")).toBe("none");
  expect(kind({ "2": decided("5", "recommended"), "1a": { parentId: "2" } }, "1a")).toBe("closed");
  expect(kind({ "2": {}, "1a": { parentId: "2" } }, "2")).toBe("first");
});

test("what is left leaves out the decided, the held over and what is no longer open, in the agenda's order", () => {
  const items = ["1a", "1", "2", "3"];
  const left = (patches: Record<string, Partial<SnapProposal>>) =>
    leftToDecide(only({ "1a": {}, "1": {}, "2": {}, "3": {}, ...patches }), { items, since: 10 }, TODAY);
  expect(left({})).toEqual(items);
  expect(left({ "1": decided("11", "recommended") })).toEqual(["1a", "2", "3"]);
  expect(left({ "2": { stateHistory: [held("11", "2099-01-14")] } })).toEqual(["1a", "1", "3"]);
  expect(left({ "2": { stateHistory: [held("11", TODAY)] } })).toEqual(items);
  expect(left({ "3": { state: "withdrawn" } })).toEqual(["1a", "1", "2"]);
  // Held over before the meeting with its vote open: on the agenda, so still to settle until it is put off again.
  expect(left({ "2": { locked: true, stateHistory: [held("9", "2099-01-14")] } })).toEqual(items);
  expect(left({ "2": { locked: true, stateHistory: [held("9", "2099-01-14"), held("11", "2099-02-14")] } })).toEqual(["1a", "1", "3"]);
  expect(leftToDecide(only({ "1": {} }), { items, since: 10 }, TODAY)).toEqual(["1"]);
});

/** Three proposals and an amendment to the first, in the chair's order where one is given. */
const inOrder = (agenda_order?: string[], report_order?: string[], patches: Record<string, Partial<SnapProposal>> = {}): SetSnapshot => {
  const set = only({ "1a": { parentId: "1", depth: 1 }, "1": {}, "2": {}, "3": {}, ...patches });
  return { ...set, config: { ...set.config, ...(agenda_order && { agenda_order }), ...(report_order && { report_order }) } };
};

test("the chair's order for the meeting comes first, then the report's, then the text's; an amendment goes with what it amends", () => {
  expect(agendaOf(inOrder(), TODAY)).toEqual(["1a", "1", "2", "3"]);
  expect(agendaOf(inOrder(["3", "1"]), TODAY)).toEqual(["3", "1a", "1", "2"]);
  expect(agendaOf(inOrder(["2"], ["3", "2"]), TODAY)).toEqual(["2", "3", "1a", "1"]);
  // Ids of nothing on the agenda, and an amendment's, place nothing.
  expect(agendaOf(inOrder(["gone", "1a", "2"]), TODAY)).toEqual(["2", "1a", "1", "3"]);
});

test("the order sheet lists top-level items with the amendments that go before each", () => {
  expect(orderedTops(inOrder(["3"]), TODAY)).toEqual([
    { id: "3", before: [] },
    { id: "1", before: ["1a"] },
    { id: "2", before: [] },
  ]);
});

test("saving an order keeps what is still on the agenda, and nothing where it is the order there would be anyway", () => {
  const decided2 = { "2": { locked: true, status: "recommended", statusHistory: [entry("10", "recommended")] } };
  expect(orderToKeep(inOrder(), ["3", "1", "2"], TODAY)).toEqual(["3", "1", "2"]);
  expect(orderToKeep(inOrder(undefined, undefined, decided2), ["3", "2", "1"], TODAY)).toEqual(["3", "1"]);
  expect(textOrder(inOrder(["3", "1", "2"]), ["3", "1", "2"], TODAY)).toEqual(["1", "2", "3"]);
  expect(orderToKeep(inOrder(["3", "1", "2"]), ["1", "2", "3"], TODAY)).toEqual([]);
});

test("a running meeting takes a new order: what is settled stays in front, the rest follow the chair, and nothing is lost", () => {
  const decided2 = { "2": { locked: true, status: "recommended", statusHistory: [entry("10", "recommended")] } };
  expect(inNewOrder(inOrder(["3", "1"], undefined, decided2), ["1a", "1", "2", "3"], TODAY)).toEqual(["2", "3", "1a", "1"]);
});

test("only a record newer than the one it came from changes a running meeting's order, so two tabs never write it back and forth", () => {
  const at = (order: string | undefined, orderAt?: number) => ({
    since: 0,
    items: [],
    cur: null,
    ...(order !== undefined && { order }),
    ...(orderAt !== undefined && { orderAt }),
  });
  expect(reordered(inOrder(["3", "1"]), at("", 4), 5)).toBe(true);
  // The other tab has taken it from revision 5; this one still holds the record of revision 4, without it.
  expect(reordered(inOrder(), at("3,1", 5), 4)).toBe(false);
  expect(reordered(inOrder(), at("3,1", 5), 5)).toBe(false);
  expect(reordered(inOrder(), at("3,1", 5), 6)).toBe(true); // taken back since
  expect(reordered(inOrder(["3", "1"]), at("3,1", 5), 9)).toBe(false);
  expect(reordered(inOrder(["3"]), at(undefined), 0)).toBe(true); // a meeting kept before there was an order
});

test("Next goes to the first item left after the current one, then back to what was passed over, never to one settled", () => {
  const items = ["1a", "1", "2", "3"];
  expect(nextItem({ items, cur: null }, items)).toBe("1a");
  expect(nextItem({ items, cur: "1a" }, ["1a", "2", "3"])).toBe("2");
  expect(nextItem({ items, cur: "2" }, ["1", "3"])).toBe("3");
  expect(nextItem({ items, cur: "3" }, ["1", "3"])).toBe("1");
  // Only the one in the bar is left, or nothing is.
  expect(nextItem({ items, cur: "3" }, ["3"])).toBeNull();
  expect(nextItem({ items, cur: "3" }, [])).toBeNull();
});

test("a result dated another day is not counted as outside the meeting, however late it was recorded", () => {
  expect(outsideOn(only({ "2": decided("99", "recommended", { date: "2026-12-03" }) }), at({ day: TODAY, until: 20 }))).toBe(0);
});

test("a hold lifted by opening the vote later in the meeting is not listed", () => {
  const set = only({
    "2": {
      stateHistory: [held("11", "2099-01-14")],
      considerationHistory: [{ id: "12", action: "begin", boundRev: 1, by: "Secretname", date: DATE }],
    },
  });
  expect(minutesOf(set, at())).toEqual([]);
});

test("a minority report short of signers is not put to the meeting, unless its vote is open", () => {
  const snap = { minorityReport: { allowed: true, minSigners: 2, basis: "RONR" } } as unknown as Snapshot;
  const minorityReport = { for: "1", signers: [{ name: "A" }] } as unknown as SnapProposal["minorityReport"];
  expect(agendaOf(only({ "2": { minorityReport } }), TODAY, snap)).toEqual([]);
  expect(agendaOf(only({ "2": { minorityReport, locked: true } }), TODAY, snap)).toEqual(["2"]);
  // The bar's count leaves it out too.
  expect(leftToDecide(only({ "2": { minorityReport } }), { items: ["2"], since: 0 }, TODAY, snap)).toEqual([]);
  expect(leftToDecide(only({ "2": { minorityReport, locked: true } }), { items: ["2"], since: 0 }, TODAY, snap)).toEqual(["2"]);
});

const NEXT = "2026-12-21";

test("a day's list holds every event dated that day, whatever its number, and only those", () => {
  const set = only({
    "2": decided("40", "recommended", { withoutObjection: true }),
    "3": decided("7", "not-recommended", { consensus: true, date: NEXT }),
    "5": { stateHistory: [held("8", "2099-01-14", "waiting for counsel")] },
  });
  expect(minutesOn(set, DATE)).toEqual([
    expect.stringContaining(`${title("5")}: held over until`),
    `${title("2")}: Recommended, without objection`,
  ]);
  expect(minutesDayText(set, NEXT)).toBe(`For the minutes, 21 Dec 2026\n${title("3")}: Not recommended, by consensus`);
  expect(minuteDays(set, set.proposals).sort()).toEqual([DATE, NEXT]);
});

test("a result reopened on a later day stays on its day and says so; that day says what it was", () => {
  const set = only({
    "2": {
      statusHistory: [
        entry("11", "recommended", { withoutObjection: true }),
        entry("12", "discussing", { reconsiders: "11", note: "new facts", date: NEXT }),
      ],
    },
  });
  expect(minutesOn(set, DATE)).toEqual([`${title("2")}: Recommended, without objection; reopened 21 Dec 2026`]);
  expect(minutesOn(set, NEXT)).toEqual([`${title("2")}: was Recommended, without objection, on 20 Dec 2026, reopened (new facts)`]);
});

test("a result taken back as recorded in error, on any day, has no line on its own day", () => {
  const set = only({
    "2": { statusHistory: [entry("11", "recommended"), entry("12", "discussing", { reconsiders: "11", note: IN_ERROR, date: NEXT })] },
  });
  expect(minutesOn(set, DATE)).toEqual([]);
  expect(minutesOn(set, NEXT)).toEqual([`${title("2")}: was Recommended on 20 Dec 2026, recorded in error and taken back`]);
  expect(minuteDays(set, set.proposals)).toEqual([]);
});

test("a withdrawal is listed on a day the committee acted, and makes no day of its own", () => {
  const out: StateEvent = { id: "12", event: "withdraw", by: "x", date: DATE };
  const alone = only({ "2": { state: "closed", stateHistory: [out] } });
  expect(minutesOn(alone, DATE)).toEqual([`${title("2")}: withdrawn`]);
  expect(minuteDays(alone, alone.proposals)).toEqual([]);
  const beside = only({ "2": { state: "closed", stateHistory: [out] }, "3": decided("13", "recommended") });
  expect(minuteDays(beside, beside.proposals)).toEqual([DATE]);
});

test("a day's hold-over is not erased by a later day's decision", () => {
  const set = only({ "2": { ...decided("20", "recommended", { date: NEXT }), stateHistory: [held("11", "2099-01-14")] } });
  expect(minutesOn(set, DATE)).toEqual([expect.stringContaining("held over until")]);
  expect(minutesOn(set, NEXT)).toEqual([`${title("2")}: Recommended`]);
});

test("a day's hold-over is lifted by a vote opened that day, not by one opened later", () => {
  const begun = (date: string) =>
    only({
      "2": { stateHistory: [held("11", "2099-01-14")], considerationHistory: [{ id: "12", action: "begin", boundRev: 1, by: "x", date }] },
    });
  expect(minutesOn(begun(DATE), DATE)).toEqual([]);
  expect(minutesOn(begun(NEXT), DATE)).toEqual([expect.stringContaining("held over until")]);
});

test("a count corrected on a later day is listed on that day", () => {
  const set = only({
    "2": decided("11", "recommended", {
      tally: { yes: 6, no: 3, abstain: 0 },
      corrections: [
        { id: "12", tally: { yes: 6, no: 3, abstain: 0 }, reason: "miscounted", source: "notes", by: "x", date: NEXT, recordedAt: NEXT },
      ],
    }),
  });
  expect(minutesOn(set, NEXT)).toEqual([`${title("2")}: count corrected to 6 yes, 3 no, 0 abstain (miscounted)`]);
});
