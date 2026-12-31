import { expect, it } from "vitest";
import { meetingMates, passageMates, type Mate } from "./passageMates";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const text = "## Rule 1\n\n### 1.1 Quiet hours\n\nQuiet for sixty minutes.\n";
const p = (id: string, number: number, words: string, over: object = {}) =>
  ({
    id,
    number,
    title: id,
    state: "open",
    status: "review",
    locked: false,
    alternatives: [],
    statusHistory: [],
    considerationHistory: [],
    stateHistory: [],
    blanks: {},
    edits: { rules: [[4, 5, [words]]] },
    ...over,
  }) as unknown as SnapProposal;
const set = {
  config: {
    statuses: [
      { id: "review", label: "Under review" },
      { id: "rec", label: "Recommended", decided: true, in_package: true },
    ],
    documents: [{ id: "rules", title: "House Rules", structure: { level1: "Rule", level2: "Rule" } }],
  },
  documents: [{ id: "rules", base: { sha: "a", text } }],
  proposals: [
    p("Z", 1, "Forty."),
    p("Z.a1", 2, "Forty-five.", { parentId: "Z" }),
    p("AC", 3, "Forty-five!", { alternatives: ["Z"] }),
    p("M", 4, "Loud.", { status: "rec", locked: true, statusHistory: [{ id: "1", status: "rec" }] }),
    p("V", 5, "Vote.", { locked: true }),
  ],
} as unknown as SetSnapshot;
const said = (mates: Mate[]) => mates.map((m) => `#${m.p.id} (${m.words})`);
const of = (id: string) => set.proposals.find((x) => x.id === id)!;

it("names the others on a passage with how each stands, a competing version of what an amendment amends among them", () => {
  expect(passageMates(set, of("Z.a1")).unit).toBe("rule");
  expect(said(passageMates(set, of("Z.a1")).mates)).toEqual(["#AC (competing version of #Z)", "#M (recommended)", "#V (vote open)"]);
  expect(said(passageMates(set, of("Z")).mates)).toEqual(["#AC (competing version of #Z)", "#M (recommended)", "#V (vote open)"]);
  expect(said(passageMates(set, of("M")).mates)).toEqual([
    "#Z (still to decide)",
    "#Z.a1 (still to decide)",
    "#AC (still to decide)",
    "#V (vote open)",
  ]);
});

it("in a meeting names its own family first", () => {
  expect(said(meetingMates(set, of("Z.a1"))).slice(0, 2)).toEqual([
    "#Z (amended by #Z.a1, still to decide)",
    "#AC (competing version of #Z)",
  ]);
  expect(said(meetingMates(set, of("Z")))[0]).toBe("#Z.a1 (amends #Z)");
});
