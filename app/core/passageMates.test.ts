import { expect, it } from "vitest";
import {
  conditionWords,
  dependsStanding,
  meetingMates,
  passageMates,
  sharedPassage,
  sharedStanding,
  standingWords,
  type Mate,
} from "./passageMates";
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
  expect(said(passageMates(set, of("M")).mates)).toEqual(["#Z ()", "#Z.a1 ()", "#AC ()", "#V (vote open)"]);
});

it("in a meeting names its own family first", () => {
  expect(said(meetingMates(set, of("Z.a1"))).slice(0, 2)).toEqual(["#Z (amended by #Z.a1)", "#AC (competing version of #Z)"]);
  expect(said(meetingMates(set, of("Z")))[0]).toBe("#Z.a1 (amends #Z)");
});

it("says a standing once only where two or more mates share one that names no other proposal", () => {
  const mates = (...words: string[]) => words.map((w): Mate => ({ p: of("Z"), words: w }));
  expect(sharedStanding(mates("recommended", "recommended"))).toBe("both recommended");
  expect(sharedStanding(mates("", ""))).toBeNull(); // still to decide: the bare numbers say it
  expect(sharedStanding(mates("recommended", "recommended", "recommended"))).toBe("all recommended");
  expect(sharedStanding(mates("vote open", "vote open"))).toBe("both with the vote open");
  expect(sharedStanding(mates("vote open again", "vote open again", "vote open again"))).toBe("all with the vote open again");
  expect(sharedStanding(mates("recommended"))).toBeNull();
  expect(sharedStanding(mates("", "recommended", ""))).toBeNull();
  expect(sharedStanding(mates("competing version of #Z", "competing version of #Z"))).toBeNull();
  expect(sharedStanding([])).toBeNull();
});

it("says after each proposal a line names where it stands", () => {
  const named = {
    ...set,
    config: { ...set.config, statuses: [...set.config.statuses, { id: "no", label: "Not recommended", decided: true }] },
    proposals: [
      p("N", 1, "a", { status: "rec", locked: true }),
      p("P", 2, "b", { status: "no", locked: true }),
      p("H", 3, "c"),
      p("S", 4, "d", { state: "withdrawn" }),
      p("V", 5, "e", { locked: true }),
      p("H.a1", 6, "f", { parentId: "H", state: "closed", folded: true }),
      p("T", 7, "g", { state: "closed" }),
    ],
  } as unknown as SetSnapshot;
  expect(named.proposals.map((q) => standingWords(named, q))).toEqual([
    "recommended",
    "not recommended",
    "still to decide",
    "withdrawn",
    "vote open",
    "folded into #H",
    "closed",
  ]);
  expect(conditionWords(named, "Only if #N and #P pass. See #H, #zz.")).toBe(
    "Only if #N (recommended) and #P (not recommended) pass. See #H (still to decide), #zz.",
  );
  expect(dependsStanding(named, "If #S")).toEqual([{ text: "If " }, { text: "#S", id: "S", standing: "withdrawn" }]);
});

it("says a shared passage once only where every row's line is accounted for by the rows listed", () => {
  const rows = (...ids: string[]) => ids.map(of);
  expect(sharedPassage(set, rows("Z", "Z.a1", "AC", "M", "V"))).toBeNull(); // #Z.a1 names #AC as a competing version of #Z
  expect(sharedPassage(set, rows("Z", "M", "V"))).toBeNull(); // #AC is named and not listed
  expect(sharedPassage(set, rows("M"))).toBeNull();
  const plain = { ...set, proposals: set.proposals.map((q) => ({ ...q, alternatives: [] })) } as unknown as SetSnapshot;
  const all = plain.proposals;
  expect(sharedPassage(plain, all)).toBe("All change the same rule.");
  expect(sharedPassage({ ...plain, proposals: all.slice(0, 1).concat(all[3]!) }, [all[0]!, all[3]!])).toBe("Both change the same rule.");
  // An amendment and what it amends have no line to drop, so the heading says nothing of them.
  expect(sharedPassage({ ...plain, proposals: all.slice(0, 2) }, all.slice(0, 2))).toBeNull();
});
