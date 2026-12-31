import { expect, it } from "vitest";
import { meetingMates, passageMates, sharedStanding, type Mate } from "./passageMates";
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

it("says a standing once only where two or more mates share one that names no other proposal", () => {
  const mates = (...words: string[]) => words.map((w): Mate => ({ p: of("Z"), words: w }));
  expect(sharedStanding(mates("still to decide", "still to decide"))).toBe("both still to decide");
  expect(sharedStanding(mates("recommended", "recommended", "recommended"))).toBe("all recommended");
  expect(sharedStanding(mates("vote open", "vote open"))).toBe("both with the vote open");
  expect(sharedStanding(mates("vote open again", "vote open again", "vote open again"))).toBe("all with the vote open again");
  expect(sharedStanding(mates("still to decide"))).toBeNull();
  expect(sharedStanding(mates("still to decide", "recommended", "still to decide"))).toBeNull();
  expect(sharedStanding(mates("competing version of #Z", "competing version of #Z"))).toBeNull();
  expect(sharedStanding([])).toBeNull();
});
