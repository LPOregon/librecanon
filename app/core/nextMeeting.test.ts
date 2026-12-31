import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { agendaOf } from "./meeting";
import { nextMeeting, nextMeetingText } from "./nextMeeting";
import type { SetSnapshot, SnapProposal, Snapshot } from "./snapshot";

const base = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot).sets.find(
  (s) => s.id === "birthday-party",
)!;
const TODAY = "2026-12-30";
const only = (patches: Record<string, Partial<SnapProposal>>, report_order: string[] = []): SetSnapshot => ({
  ...base,
  config: { ...base.config, report_order },
  proposals: base.proposals.filter((p) => patches[p.id]).map((p) => ({ ...p, ...patches[p.id] })),
});
const until = (to: string, note = "numbers"): Partial<SnapProposal> => ({
  stateHistory: [{ id: "900", event: "held-over", by: "Chair", date: "2026-12-01", to, note }],
});

it("is the agenda a meeting would start with, in its order, and beside it what is put off past today", () => {
  const set = only({ "1": {}, "2": until("2027-02-01"), "3": until("2027-01-13", "counsel"), "5": until(TODAY) }, ["5", "1"]);
  const { items, later } = nextMeeting(set, TODAY);
  expect(items.map((p) => p.id)).toEqual(agendaOf(set, TODAY));
  expect(items.map((p) => p.id)).toEqual(["5", "1"]);
  expect(later.map(({ p, to, note }) => [p.id, to, note])).toEqual([
    ["3", "2027-01-13", "counsel"],
    ["2", "2027-02-01", "numbers"],
  ]);
});

it("puts one held over with its vote open on the agenda only, and leaves out what is withdrawn or closed", () => {
  const set = only({
    "1": { state: "withdrawn" },
    "2": { ...until("2027-02-01"), locked: true },
    "3": { ...until("2027-02-01"), state: "closed" },
  });
  const { items, later } = nextMeeting(set, TODAY);
  expect(items.map((p) => p.id)).toEqual(["2"]);
  expect(later).toEqual([]);
});

it("copies one line an item: its letter, title and place", () => {
  const set = {
    config: { documents: [{ id: "rules", structure: { level1: "Part", level2: "Rule" } }], statuses: [] },
    documents: [{ id: "rules", base: { sha: "s", text: "## 1. Living Here\n\n### 1.1 Quiet hours\n\nQuiet at ten.\n" } }],
  } as unknown as SetSnapshot;
  const p = (id: string, title: string, edits: object) => ({ id, title, edits }) as unknown as SnapProposal;
  expect(
    nextMeetingText(set, [p("J", "Quiet hours end at 7", { rules: [[4, 5, ["Quiet at nine."]]] }), p("K", "Thank the board", {})]),
  ).toBe("#J · Quiet hours end at 7 · Rule 1.1\n#K · Thank the board");
});
