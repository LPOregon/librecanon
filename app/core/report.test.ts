import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { freezeEdition, type PublishEditionInput } from "./edition";
import { editionDecisionLines, editionOutput } from "./editionOutput";
import type { EditionDoc, SetSnapshot, SnapProposal, Snapshot } from "./snapshot";
import { splitlines } from "./merge/merge";
import {
  reportPassages,
  diffEditions,
  leftOut,
  behindInPackage,
  illustratedReport,
  publishChecklist,
  NEW_PART,
  packageParts,
  conflictMap,
  conflictsWith,
  moveId,
  moveTo,
  notRecommended,
  packageEntries,
  packageList,
  reportBody,
  reportList,
  publicationFieldProblems,
  standingOf,
  alsoLine,
  waitingAmendmentsLine,
  changeLines,
  reasonsBeforeChange,
  reserveLine,
} from "./report";

const birthdayParty = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find(
    (s) => s.id === "birthday-party",
  )!;

const lpNational = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find(
    (s) => s.id === "lp-national",
  )!;

const doc = (s: SetSnapshot) => s.documents[0]!.id;
// A proposal that replaces base line 0..1 of the first document with `text`; two of them on the same line hard-conflict.
const mk = (s: SetSnapshot, id: string, number: number, text: string, extra: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    ...s.proposals[0]!,
    id,
    number,
    state: "open",
    parentId: undefined,
    status: "draft",
    statusHistory: [],
    stateHistory: [],
    edits: { [doc(s)]: [[0, 1, [text]]] },
    ...extra,
  }) as unknown as SnapProposal;
const withProposals = (s: SetSnapshot, proposals: SnapProposal[], report_order?: string[]): SetSnapshot =>
  ({ ...s, proposals, config: { ...s.config, report_order } }) as SetSnapshot;
const binding = (boundRev: number, blanks: SnapProposal["blanks"] = {}) => ({
  boundRev,
  wording: { boundRev, baseShas: {}, blanks, edits: "current" as const },
});
const recommend = (p: SnapProposal, status = "recommended"): SnapProposal => ({
  ...p,
  status,
  locked: true,
  statusHistory: [{ id: "1", status, ...binding(p.revision, p.blanks) }],
});

it("withholds package passages when no standing decision exists or the binding cannot be resolved", () => {
  const s = birthdayParty();
  const p = recommend(mk(s, "A", 1, "Unverified draft wording."));
  const vote = { id: "1", status: p.status, tally: { yes: 7, no: 1, abstain: 0 } };
  const boundRev = p.revision;
  const { wording } = binding(boundRev);
  const cases = [
    { history: [], label: "No standing decision recorded" },
    { history: [vote], label: "Exact wording not recorded" },
    { history: [{ ...vote, boundRev, wording: { ...wording, edits: null } }], label: "Exact wording unavailable" },
    {
      history: [{ ...vote, boundRev, wording: { ...wording, edits: { [doc(s)]: { baseSha: "missing", edits: p.edits[doc(s)]! } } } }],
      label: "Exact wording unavailable",
    },
  ];
  for (const { history, label } of cases) {
    const [entry] = packageEntries(withProposals(s, [{ ...p, statusHistory: history }]));
    expect(entry).toMatchObject({ decision: history[0] ?? null, wordingProblem: label, passages: [] });
  }
});

it("keeps the package passages for a revision-bound amendment", () => {
  const s = birthdayParty();
  const parent = recommend(mk(s, "A", 1, "Parent wording."));
  const child = recommend(mk(s, "A.1", 2, "Amended wording.", { parentId: parent.id }));
  expect(packageEntries(withProposals(s, [parent, child]))[1]?.passages[0]?.proposed).toEqual(["Amended wording."]);
});

describe("report order", () => {
  const s = birthdayParty();
  const three = [mk(s, "a", 3, "A"), mk(s, "b", 1, "B"), mk(s, "c", 2, "C")];

  it("puts listed ids first in listed order, then the rest by number", () => {
    expect(reportList(withProposals(s, three, ["a"])).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(reportList(withProposals(s, three, ["c", "a"])).map((p) => p.id)).toEqual(["c", "a", "b"]);
  });
  it("is all open top-level by number with no report_order", () => {
    expect(reportList(withProposals(s, three)).map((p) => p.id)).toEqual(["b", "c", "a"]);
  });
  it("ignores unknown, withdrawn and non-open ids and omits amendments", () => {
    const list = [
      ...three,
      mk(s, "w", 4, "W", { state: "withdrawn" }),
      mk(s, "k", 5, "K", { state: "closed" }),
      mk(s, "amd", 6, "M", { parentId: "a" }),
    ];
    expect(reportList(withProposals(s, list, ["zzz", "w", "k", "amd", "c"])).map((p) => p.id)).toEqual(["c", "b", "a"]);
  });
  it("moveId swaps with a neighbour and stops at the ends", () => {
    expect(moveId(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveId(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "z", 1)).toEqual(["a", "b", "c"]);
  });
  it("moveTo puts an item at an index and ignores a bad one", () => {
    expect(moveTo(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveTo(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveTo(["a", "b", "c"], "b", 1)).toEqual(["a", "b", "c"]);
    expect(moveTo(["a", "b", "c"], "b", 3)).toEqual(["a", "b", "c"]);
    expect(moveTo(["a", "b", "c"], "z", 0)).toEqual(["a", "b", "c"]);
  });
});

describe("conflict counts", () => {
  const s = birthdayParty();
  const set = withProposals(s, [
    mk(s, "a", 1, "A"),
    mk(s, "b", 2, "B"),
    mk(s, "kid", 3, "K", { parentId: "a" }),
    mk(s, "w", 4, "W", { state: "withdrawn" }),
    mk(s, "far", 5, "F", { edits: { [doc(s)]: [] } as never }),
  ]);
  const map = conflictMap(set);

  it("is symmetric and leaves out ancestor pairs, withdrawn and non-overlapping proposals", () => {
    expect(map.get("a")).toEqual(["b"]);
    expect(map.get("b")).toEqual(["a", "kid"]);
    expect(map.get("a")).not.toContain("kid");
    expect(map.has("w")).toBe(false);
    expect(map.get("far")).toEqual([]);
  });
  it("leaves out a decided proposal that is not in the package, but still lists it on its own page", () => {
    const decided = withProposals(s, [
      mk(s, "a", 1, "A"),
      mk(s, "b", 2, "B", { status: "not-recommended", locked: true } as Partial<SnapProposal>),
    ]);
    expect(conflictMap(decided).has("b")).toBe(false);
    expect(conflictMap(decided).get("a")).toEqual([]);
    expect(conflictMap(decided, "b").get("b")).toEqual(["a"]);
  });
  it("leaves out an amendment whose words its parent has: the parent clashes for both", () => {
    const taken = withProposals(s, [mk(s, "a", 1, "A"), mk(s, "b", 2, "B"), mk(s, "kid", 3, "A", { parentId: "a" })]);
    expect(conflictMap(taken).get("b")).toEqual(["a"]);
    expect(conflictMap(taken, "kid").has("kid")).toBe(false);
  });
  it("leaves out a rejected amendment, so its sibling no longer conflicts with it", () => {
    const two = withProposals(s, [
      mk(s, "a", 1, "A"),
      mk(s, "k1", 2, "K1", { parentId: "a", status: "rejected", locked: true } as Partial<SnapProposal>),
      mk(s, "k2", 3, "K2", { parentId: "a", status: "pending" }),
    ]);
    expect(conflictMap(two).has("k1")).toBe(false);
    expect(conflictMap(two).get("k2")).toEqual([]);
  });
  it("leaves out an undecided amendment under a proposal decided against, until that decision is reopened", () => {
    const no = { status: "not-recommended", locked: true } as Partial<SnapProposal>;
    const under = (parent: Partial<SnapProposal>) =>
      withProposals(s, [mk(s, "a", 1, "A", parent), mk(s, "b", 2, "B"), mk(s, "kid", 3, "K", { parentId: "a", status: "pending" })]);
    expect(conflictMap(under(no)).get("b")).toEqual([]);
    expect(conflictMap(under(no)).has("kid")).toBe(false);
    expect(conflictMap(under(no), "kid").get("kid")).toEqual(["b"]); // its own page still says what it would have clashed with
    expect(conflictMap(under({})).get("b")).toEqual(["a", "kid"]);
    // An amendment to a declared minority report can still pass with it.
    const declared = under({ ...no, minorityReport: { for: "a", signers: [] } } as never);
    expect(conflictMap(declared).get("b")).toEqual(["kid"]);
  });
  it("keeps an adopted amendment in conflict detection, since it joins the package with its parent", () => {
    const withKid = withProposals(s, [
      recommend(mk(s, "a", 1, "A")),
      recommend(mk(s, "b", 2, "B")),
      { ...mk(s, "kid", 3, "K", { parentId: "a" }), status: "adopted", locked: true } as SnapProposal,
    ]);
    expect(conflictMap(withKid).get("kid")).toContain("b");
  });
  it("lists the decided proposals left out of the package, in report order, with the result and its date", () => {
    const decided = withProposals(s, [
      mk(s, "a", 1, "A"),
      {
        ...mk(s, "b", 2, "B"),
        ...recommend(mk(s, "b", 2, "B"), "not-recommended"),
        statusHistory: [{ id: "1", status: "not-recommended", date: "2026-11-09" }],
      },
      recommend(mk(s, "c", 3, "C")),
    ]);
    expect(notRecommended(decided).map((x) => [x.p.id, x.label, x.date])).toEqual([["b", "Not recommended", "2026-11-09"]]);
  });
  it("runs over the largest fixture well inside a second (O(n²) merges; ~15 open proposals)", () => {
    const t = performance.now();
    conflictMap(birthdayParty());
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it("conflictsWith is false for selected ids and true for an unselected conflicting one", () => {
    expect(conflictsWith(map, "b", ["a"])).toBe(true);
    expect(conflictsWith(map, "a", ["a"])).toBe(false);
    expect(conflictsWith(map, "far", ["a"])).toBe(false);
  });
});

describe("the package", () => {
  const s = birthdayParty();
  const pkgStatus = s.config.statuses.find((x) => x.in_package)!.id;
  const inPkg = (id: string, number: number, extra: Partial<SnapProposal> = {}) =>
    mk(s, id, number, id.toUpperCase(), { status: pkgStatus, ...extra });

  it("lists package members in report order with an amendment right after its ancestor; drops withdrawn, closed and others", () => {
    const set = withProposals(
      s,
      [
        inPkg("a", 1),
        inPkg("b", 2),
        inPkg("a1", 3, { parentId: "a" }),
        inPkg("w", 4, { state: "withdrawn" }),
        inPkg("k", 5, { state: "closed" }),
        mk(s, "n", 6, "N"),
      ],
      ["b", "a"],
    );
    expect(packageList(set).map((p) => p.id)).toEqual(["b", "a", "a1"]);
  });
  it("leaves out an amendment whose ancestor is withdrawn or closed", () => {
    const set = withProposals(s, [
      inPkg("a", 1, { state: "withdrawn" }),
      inPkg("a1", 2, { parentId: "a" }),
      inPkg("k", 3, { state: "closed" }),
      inPkg("k1", 4, { parentId: "k" }),
      inPkg("ok", 5),
    ]);
    expect(packageList(set).map((p) => p.id)).toEqual(["ok"]);
  });
  it("states no amendment for an edit that changes nothing", () => {
    const line = splitlines(s.documents[0]!.base.text)[0]!;
    const set = withProposals(s, [inPkg("a", 1, { edits: { [doc(s)]: [[0, 1, [line]]] } as never })]);
    expect(packageEntries(set)[0]!.passages).toEqual([]);
  });
  it("is empty when no status puts anything in the package", () => {
    const none = {
      ...s,
      proposals: [inPkg("a", 1)],
      config: { ...s.config, statuses: s.config.statuses.map((x) => ({ ...x, in_package: false })) },
    } as SetSnapshot;
    expect(packageList(none)).toEqual([]);
    expect(packageEntries(none)).toEqual([]);
  });
  it("leaves out a recommendation already in the adopted text, with what amends it, and names it", () => {
    const set = withProposals(s, [
      inPkg("a", 1, { behind: { onto: "adopted", result: "empty" } }),
      inPkg("a1", 2, { parentId: "a", behind: { onto: "a", result: "rebased" } }),
      inPkg("b", 3),
      mk(s, "c", 4, "C", { behind: { onto: "adopted", result: "empty" } }),
    ]);
    expect(packageList(set).map((p) => p.id)).toEqual(["b"]);
    expect(behindInPackage(set)).toEqual([]);
    expect(leftOut(set).adopted.map((p) => p.id)).toEqual(["a"]);
  });
  it("names the recommended amendments that leave with it, apart from those whose change the text holds too", () => {
    const rebased = { onto: "a", result: "rebased" } as const;
    const set = withProposals(s, [
      inPkg("a", 1, { behind: { onto: "adopted", result: "empty" } }),
      inPkg("changes", 2, { parentId: "a", behind: rebased }),
      inPkg("held", 3, { parentId: "a", behind: rebased, edits: { [doc(s)]: [] } }),
      inPkg("clash", 4, { parentId: "a", behind: { onto: "a", result: "conflict" }, edits: { [doc(s)]: [] } }),
      mk(s, "adopted", 5, "Ad", { parentId: "a", status: "adopted", locked: true, behind: rebased }),
      mk(s, "pending", 6, "P", { parentId: "a", behind: rebased }),
      inPkg("gone", 7, { parentId: "a", state: "withdrawn", behind: rebased }),
      inPkg("b", 8),
      inPkg("b1", 9, { parentId: "b" }),
    ]);
    const { adopted, withParent } = leftOut(set);
    expect(adopted.map((p) => p.id)).toEqual(["a", "held"]);
    expect(withParent.map(({ p, parent }) => [p.id, parent])).toEqual([
      ["changes", "a"],
      ["clash", "a"],
      ["adopted", "a"],
    ]);
  });
  it("counts nothing that already stands in the text it changes as still to decide", () => {
    const set = withProposals(s, [
      mk(s, "a", 1, "A"),
      mk(s, "a1", 2, "A1", { parentId: "a", behind: { onto: "a", result: "empty" } }),
      mk(s, "a2", 3, "A2", { parentId: "a" }),
      mk(s, "c", 4, "C", { behind: { onto: "adopted", result: "empty" } }),
    ]);
    const voting = mk(s, "v", 5, "V", { locked: true, behind: { onto: "adopted", result: "empty" } });
    expect(standingOf(withProposals(s, [voting])).voting.map((p) => p.id)).toEqual(["v"]); // an open vote still has to be closed
    const { undecided, amendments } = standingOf(set);
    expect([undecided, amendments].map((list) => list.map((p) => p.id))).toEqual([["a"], ["a2"]]);
  });
  it("behindInPackage returns only behind package members", () => {
    const set = withProposals(s, [inPkg("a", 1), inPkg("b", 2, { behind: { onto: "adopted", result: "rebased" } })]);
    expect(behindInPackage(set).map((p) => p.id)).toEqual(["b"]);
  });
  it("drops a carried cut and its amendments, keeps a failed cut and a reserve item in report order, and says where each sits", () => {
    const decided = (id: string, placements: Array<[string, boolean]> = []) =>
      ({
        locked: true,
        statusHistory: [{ id: `d-${id}`, status: pkgStatus, tally: { yes: 9, no: 2, abstain: 1 } }],
        placementHistory: placements.map(([placement, carried], i) => ({
          id: `p-${id}-${i}`,
          decision: `d-${id}`,
          question: "Q",
          placement,
          carried,
          boundRev: 1,
          by: "Chair",
        })),
      }) as Partial<SnapProposal>;
    const set = withProposals(
      s,
      [
        inPkg("a", 1, decided("a", [["cut", true]])),
        inPkg("a1", 2, { parentId: "a" }),
        inPkg("b", 3, decided("b", [["cut", false]])),
        inPkg("c", 4, decided("c", [["reserve", true]])),
        inPkg("d", 5, decided("d")),
      ],
      ["c", "a", "b", "d"],
    );
    expect(packageList(set).map((p) => p.id)).toEqual(["c", "b", "d"]);
    const entries = packageEntries(set);
    expect(entries.find((e) => e.p.id === "c")?.placement?.placement).toBe("reserve");
    expect(entries.find((e) => e.p.id === "b")?.placement).toEqual({ placement: "primary", vote: null });
  });
  it("takes the decision from the standing entry, not a reconsidered one", () => {
    const e = (id: string, extra = {}) => ({ id, status: pkgStatus, date: "2026-03-01", ...extra });
    const set = withProposals(s, [
      inPkg("a", 1, {
        locked: true,
        statusHistory: [
          e("1", { tally: { yes: 1, no: 0, abstain: 0 } }),
          e("2", { reconsiders: "1" }),
          e("3", { tally: { yes: 5, no: 2, abstain: 0 } }),
        ] as never,
      }),
    ]);
    expect(packageEntries(set)[0]!.decision?.id).toBe("3");
  });
  it.each([
    ["birthday-party", birthdayParty],
    ["lp-national", lpNational],
  ])("builds a formal statement for every edit in %s", (_n, load) => {
    const set0 = load();
    const status = set0.config.statuses.find((x) => x.in_package)!.id;
    const set = { ...set0, proposals: set0.proposals.map((p) => (p.state === "open" && !p.parentId ? recommend(p, status) : p)) };
    const entries = packageEntries(set);
    expect(entries.length).toBeGreaterThan(0);
    for (const { p, passages } of entries) {
      for (const x of passages) {
        expect(x.statement).toMatch(/^To amend .+\.?”?$/);
        expect(x.statement).not.toMatch(/#{2,3} /);
      }
      for (const d of set.documents) {
        const edits = (p.edits[d.id] ?? []) as unknown as Array<[number, number, string[]]>;
        const mine = passages.filter((x) => x.doc === d.id);
        // Several edits to one paragraph share a passage: one passage per group, and every edit in exactly one group.
        const groups = reportPassages(splitlines(d.base.text), edits);
        expect(mine.map((x) => x.current)).toEqual(groups.map((g) => g.current));
        expect(groups.flatMap((g) => g.edits).sort((x, y) => x - y)).toEqual(edits.map((_, i) => i));
      }
    }
  });
});

it("requires exact nonempty report headings only on top-level package entries", () => {
  const set = birthdayParty();
  set.config.template = [{ heading: "Justification", required: true }];
  set.config.statuses = [{ ...set.config.statuses[0]!, id: "included", in_package: true }];
  const included = (id: string, number: number, body: SnapProposal["body"], parentId?: string) =>
    mk(set, id, number, "Allow 45 days.", { status: "included", body, ...(parentId && { parentId }) });
  const pending = included("A", 1, [{ heading: "justification", text: "Text" }]);
  const blank = included("B", 2, [{ heading: "Justification", text: " " }]);
  const complete = included("C", 3, [
    { heading: "Justification", text: "" },
    { heading: "Justification", text: "Because." },
    { heading: "Extra", text: "Keep this." },
  ]);
  const amendment = included("B.a1", 4, [], "B");
  const outside = mk(set, "D", 5, "Other.", { body: [] });
  expect(publicationFieldProblems(withProposals(set, [pending, blank, complete, amendment, outside], ["B", "A"]))).toEqual([
    { id: "B", headings: ["Justification"] },
    { id: "A", headings: ["Justification"] },
  ]);
});

describe("report rationales accepted after the vote", () => {
  const base = () => {
    const set = birthdayParty();
    set.config.template = [
      { heading: "Problem", role: "rationale", required: true },
      { heading: "Effective date", role: "proviso", required: true },
      { heading: "Benefit", role: "rationale" },
      { heading: "Notes", role: "notes" },
    ];
    set.config.statuses = [
      { ...set.config.statuses[0]!, id: "draft", default: true, applies_to: ["proposal", "amendment"] },
      { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true },
    ];
    return set;
  };
  const decided = (set: SetSnapshot, over: Partial<SnapProposal> = {}) =>
    mk(set, "A", 1, "Allow 45 days.", {
      status: "recommended",
      locked: true,
      statusHistory: [{ id: "7", status: "recommended", ...binding(2), tally: { yes: 5, no: 1, abstain: 0 } }],
      body: [
        { heading: "Effective date", text: "On adoption." },
        { heading: "Notes", text: "Kept." },
      ],
      ...over,
    });
  const accepted = (id: string, heading: string, text: string, decision = "7", revision = 2) => ({
    id,
    heading,
    text,
    decision,
    revision,
    acceptedBy: "Chris Chair",
    acceptedAt: "2026-11-20T00:00:00Z",
  });

  it("blank → accepted → corrected: the required heading is missing, then filled, then the correction replaces it, in template order", () => {
    const set = base();
    const blank = decided(set);
    expect(publicationFieldProblems(withProposals(set, [blank]))).toEqual([{ id: "A", headings: ["Problem"] }]);
    const once = decided(set, { rationales: [accepted("1", "Problem", "Supplied after the vote.")] });
    expect(reportBody(set, once)).toEqual([
      { heading: "Problem", text: "Supplied after the vote." },
      { heading: "Effective date", text: "On adoption." },
      { heading: "Notes", text: "Kept." },
    ]);
    expect(publicationFieldProblems(withProposals(set, [once]))).toEqual([]);
    const corrected = decided(set, {
      rationales: [accepted("1", "Problem", "Supplied after the vote."), accepted("2", "Problem", "Corrected.")],
    });
    expect(reportBody(set, corrected)[0]).toEqual({ heading: "Problem", text: "Corrected." });
  });

  it("keeps a voted rationale with no acceptance, and replaces only the matching heading's text when one is accepted", () => {
    const set = base();
    const voted = decided(set, {
      body: [
        { heading: "Problem", text: "Voted reason." },
        { heading: "Effective date", text: "On adoption." },
      ],
    });
    expect(reportBody(set, voted)).toEqual(voted.body);
    const replaced = decided(set, { body: voted.body, rationales: [accepted("3", "Problem", "Accepted reason.")] });
    expect(reportBody(set, replaced)).toEqual([
      { heading: "Problem", text: "Accepted reason." },
      { heading: "Effective date", text: "On adoption." },
    ]);
  });

  it("resolves two rationale headings independently and never touches the proviso or notes", () => {
    const set = base();
    const p = decided(set, { rationales: [accepted("1", "Benefit", "It helps."), accepted("2", "Problem", "It is broken.")] });
    expect(reportBody(set, p)).toEqual([
      { heading: "Problem", text: "It is broken." },
      { heading: "Effective date", text: "On adoption." },
      { heading: "Benefit", text: "It helps." },
      { heading: "Notes", text: "Kept." },
    ]);
  });

  it("ignores an acceptance for another decision or revision, a heading no longer designated, and an amendment", () => {
    const set = base();
    const p = decided(set, {
      rationales: [
        accepted("1", "Problem", "Old decision.", "6"),
        accepted("2", "Problem", "Old revision.", "7", 1),
        accepted("3", "Notes", "Not a rationale."),
      ],
    });
    expect(reportBody(set, p)).toEqual(p.body);
    set.config.template[0]!.heading = "Reasons";
    expect(reportBody(set, decided(set, { rationales: [accepted("4", "Problem", "Renamed away.")] }))).toEqual(p.body);
    const amendment = decided(set, { parentId: "Z", rationales: [accepted("5", "Problem", "Amendment.")] });
    expect(reportBody(set, amendment)).toEqual(amendment.body);
  });

  it("still blocks publication on a blank required proviso, and leaves the proposal it projects untouched", () => {
    const set = base();
    const p = decided(set, { body: [{ heading: "Effective date", text: " " }], rationales: [accepted("1", "Problem", "Filled.")] });
    const before = structuredClone(p);
    expect(publicationFieldProblems(withProposals(set, [p]))).toEqual([{ id: "A", headings: ["Effective date"] }]);
    expect(packageEntries(withProposals(set, [p]))[0]!.p.body[0]).toEqual({ heading: "Problem", text: "Filled." });
    expect(p).toEqual(before);
  });
});

it("states the standalone consequential change without changing B's adopted target", async () => {
  const { default: fixture } = await import("../../fixtures/structural-numbering.json");
  const s = birthdayParty();
  s.documents[0]!.base.text = fixture.base.join("\n");
  const set = withProposals(
    s,
    ["A", "B"].map((id, i) =>
      recommend(
        mk(s, id, i + 1, "", {
          edits: { bylaws: fixture.edits[id as "A" | "B"] } as unknown as SnapProposal["edits"],
        }),
      ),
    ),
  );
  const [a, b] = packageEntries(set);
  expect(a?.passages[0]?.statement).toContain("Renumber Sections 4 and 5 as Sections 5 and 6, respectively.");
  expect(a?.passages.flatMap((p) => p.proposed)).toContain("### Sec. 4. Registration");
  expect(b?.passages[0]?.statement).toContain("Section 4");
  expect(b?.passages[0]?.statement).not.toContain("Renumber");
});

it("states where a heading is inserted within a passage", () => {
  const s = birthdayParty();
  s.documents[0]!.base.text = "## Article I\n### Section 1\nFirst paragraph.\n\nLast paragraph.\n### Section 2\nClosing paragraph.";
  const a = recommend(mk(s, "A", 1, "", { edits: { bylaws: [[3, 3, ["### A new heading", "New wording."]]] } }));
  const text = packageEntries(withProposals(s, [a]))[0]?.passages[0]?.statement;
  expect(text).toContain("after the sentence “First paragraph.”");
  expect(text).not.toContain("before Article I, Section 2");
});

it("lists items to ratify first, each part in report order, and marks the parts only when both exist (R12)", () => {
  const s = birthdayParty();
  const a = recommend(mk(s, "A", 1, "Alpha."));
  const r = { ...recommend(mk(s, "R", 2, "Ratified."), "ratify"), passedFirst: "2025" };
  const b = recommend(mk(s, "B", 3, "Beta."));
  const both = packageList(withProposals(s, [a, r, b], ["B", "A", "R"]));
  expect(both.map((p) => p.id)).toEqual(["R", "B", "A"]);
  const label = (p: SnapProposal) => s.config.statuses.find((x) => x.id === p.status)!.label;
  expect(packageParts(both, label)).toEqual(
    new Map([
      [0, "To ratify"],
      [1, NEW_PART],
    ]),
  );
  expect(packageParts(packageList(withProposals(s, [a, b])), label).size).toBe(0);
  expect(packageParts(packageList(withProposals(s, [r])), label).size).toBe(0);
  // Two passed-first items in different statuses: the part names both.
  const r2 = { ...recommend(mk(s, "S", 4, "Second."), "recommended"), passedFirst: "2025" };
  expect(packageParts(packageList(withProposals(s, [a, r, r2])), label).get(0)).toBe("To ratify · Recommended");
  // The chair's order cannot put a new item above one to ratify.
  expect(reportList(withProposals(s, [a, r, b], ["A", "R", "B"])).map((p) => p.id)).toEqual(["R", "A", "B"]);
});

describe("published packets", () => {
  const s = birthdayParty();
  const snap = (set: SetSnapshot): Snapshot => ({
    v: 2,
    generatedAt: "2026-11-20",
    visibility: "public",
    revision: 1,
    minorityReport: { allowed: true, minSigners: 1 },
    organization: { name: "Original organization" },
    easterEggs: false,
    sets: [{ ...set, config: { ...set.config, template: [] } }],
  });
  const status = s.config.statuses.find((x) => x.in_package)!.id;
  const recommended = (id: string, number: number, text: string, extra: Partial<SnapProposal> = {}) =>
    recommend(mk(s, id, number, text, { considerationHistory: [], behind: undefined, ...extra } as Partial<SnapProposal>), status);
  const request: PublishEditionInput = {
    set: s.id,
    expectedRevision: 1,
    slug: "draft-1",
    title: "Town hall packet",
    date: "2026-11-19",
    designation: "draft",
    composite: { included: true },
  };
  const published = (set: SetSnapshot, changes: Partial<PublishEditionInput> = {}): EditionDoc => {
    const input = { ...request, ...changes };
    const frozen = freezeEdition(snap(set), input);
    if (!frozen.ok) throw new Error(JSON.stringify(frozen.problems));
    return {
      ...frozen.payload,
      set: s.id,
      slug: input.slug,
      name: input.title,
      designation: input.designation,
      publishedAt: "2026-11-20",
      publishedBy: "Chair",
    };
  };

  it("prints a minority report on the item's own decision, which the package leaves out", () => {
    const base = recommended("A", 1, "Kept.\n");
    const own = recommend(mk(s, "B", 2, "Cut.\n"), "not-recommended");
    own.minorityReport = { for: "B", declaredAt: "2026-11-20", signers: [{ name: "Ada" }] };
    const doc = published({ ...s, proposals: [base, own] });
    expect(doc.package).toEqual(["A"]);
    expect(doc.proposals.map((p) => p.id)).toContain("B");
  });
  const onOwnDecision = (extra: Partial<SnapProposal> = {}) => ({
    ...recommend(mk(s, "B", 2, "Cut.\n", { considerationHistory: [], behind: undefined } as Partial<SnapProposal>), "not-recommended"),
    minorityReport: { for: "B", declaredAt: "2026-11-20", signers: [{ name: "Ada" }] },
    ...extra,
  });

  it("leaves out a minority report on its own decision once that is reopened, or while it is short of signers", () => {
    const own = onOwnDecision();
    const reopened = {
      ...own,
      status: "discussing",
      statusHistory: [
        ...own.statusHistory,
        { ...own.statusHistory.at(-1)!, id: "again", status: "discussing", reconsiders: own.statusHistory.at(-1)!.id },
      ],
    };
    const short = { ...s, config: { ...s.config, minority_report: { min_signers: 2 } } };
    for (const set of [
      { ...s, proposals: [recommended("A", 1, "Kept.\n"), reopened] },
      { ...short, proposals: [recommended("A", 1, "Kept.\n"), own] },
    ])
      expect(published(set).proposals.map((p) => p.id)).toEqual(["A"]);
  });

  it("refuses the edition for a minority report on its own decision that is behind or lacks a required heading, as for any other", () => {
    const base = recommended("A", 1, "Kept.\n");
    const problems = (own: SnapProposal, template = s.config.template) => {
      const set = { ...s, proposals: [base, own] };
      const frozen = freezeEdition({ ...snap(set), sets: [{ ...set, config: { ...set.config, template } }] }, request);
      return frozen.ok ? [] : frozen.problems;
    };
    expect(problems(onOwnDecision({ behind: { onto: "adopted", result: "conflict" } as SnapProposal["behind"] }))).toEqual([
      { code: "behind", id: "B" },
    ]);
    expect(problems(onOwnDecision(), [{ heading: "Why", required: true }] as SetSnapshot["config"]["template"])).toContainEqual({
      code: "missing-fields",
      id: "B",
      headings: ["Why"],
    });
  });

  it("renders adopted context for separate insertions from a frozen edition", () => {
    const base = "# Rules\n\nFirst paragraph.\n\nSecond paragraph.\n";
    const documents = s.documents.map((d, i) => (i ? d : { ...d, base: { ...d.base, text: base } }));
    const p = recommended("2", 2, "", {
      edits: {
        [doc(s)]: [
          [4, 4, ["New rule.", ""]],
          [6, 6, ["", "New rule."]],
        ],
      },
    });
    const set = withProposals({ ...s, documents }, [p]);
    const e = published(set, { composite: { included: false, reason: "Omitted" } });
    expect(e.proposals[0]!.passages?.every((passage) => !Object.hasOwn(passage, "insertionContext"))).toBe(true);
    for (const view of ["report", "notice"] as const) {
      const out = editionOutput(e, view, true);
      expect(out).toContain("Unchanged context:\nFirst paragraph.");
      expect(out).toContain("Unchanged context:\nSecond paragraph.");
      expect(out).not.toContain("(insertion point)");
    }
  });

  it("keeps alternatives and labelled blank candidates in Notice while an explicit Composite selection fills its own blank", () => {
    const a = recommended("2", 2, "The limit is [[DAYS]] days.", {
      alternatives: ["4"],
      blanks: { DAYS: { label: "Days", candidates: ["20", "30"] } },
    });
    const b = recommended("4", 4, "There is no time limit.", { alternatives: ["2"], condition: "If time permits" });
    const e = published(withProposals(s, [a, b], ["4", "2"]), {
      composite: { included: true, ids: ["2"], blanks: { "2": { DAYS: "30" } } },
    });
    const notice = editionOutput(e, "notice", true);
    expect(e.package).toEqual(["4", "2"]);
    for (const value of ["#2", "#4", "The limit is [Days] days.", "Days: 20, 30", "If time permits"]) expect(notice).toContain(value);
    const composite = editionOutput(e, "composite", true);
    expect(composite).toContain("Applied in the full text as amended: #2");
    expect(composite).toContain("The limit is 30 days.");
    expect(composite).not.toContain("The limit is [[DAYS]] days.");
  });

  it("names a competing version on both items when only one declared it, never a minority report", () => {
    const a = recommended("2", 2, "First wording.");
    const b = recommended("4", 4, "Second wording.", { alternatives: ["2"] });
    const e = published(withProposals(s, [a, b]));
    expect(Object.fromEntries(e.proposals.map((p) => [p.id, p.alternatives]))).toEqual({ "2": ["4"], "4": ["2"] });
    const report = recommended("4", 4, "Second wording.", {
      alternatives: ["2"],
      minorityReport: { for: "2", declaredAt: "", signers: [] },
    });
    expect(published(withProposals(s, [a, report])).proposals.find((p) => p.id === "2")?.alternatives).toEqual([]);
  });

  it("freezes the selected insertion order and keys each Composite change to its proposal", () => {
    const a = recommended("2", 2, "", { edits: { [doc(s)]: [[11, 11, ["First wording."]]] } });
    const b = recommended("4", 4, "", { edits: { [doc(s)]: [[11, 11, ["Second wording."]]] } });
    const edition = published(withProposals(s, [a, b]), { composite: { included: true, ids: ["2", "4"], order: ["2", "4"] } });
    const output = editionOutput(edition, "composite", false);
    expect(output).toContain("Applied in the full text as amended: #4, #2");
    expect(output.indexOf("Second wording.")).toBeLessThan(output.indexOf("First wording."));
    expect(edition.compositeBadges?.[doc(s)]?.flatMap((badge) => badge.ids)).toEqual(expect.arrayContaining(["2", "4"]));
  });

  it("freezes a passed-first item and prints it first under its status label, the rest under New proposals, in Report and Notice", () => {
    const r = {
      ...recommend(mk(s, "R", 2, "Ratified wording.", { considerationHistory: [], behind: undefined } as Partial<SnapProposal>), "ratify"),
      passedFirst: "2025",
    };
    const e = published(withProposals(s, [recommended("4", 4, "New wording."), r]));
    expect(e.package).toEqual(["R", "4"]);
    expect(e.proposals.find((p) => p.id === "R")?.passedFirst).toBe("2025");
    for (const kind of ["report", "notice"] as const) {
      const out = editionOutput(e, kind, true);
      expect(out, kind).toMatch(/## To ratify\n\n### 1\. #R [\s\S]*## New proposals\n\n### 2\. #4 /);
    }
    const one = published(withProposals(s, [recommended("4", 4, "New wording.")]));
    expect(editionOutput(one, "report", true)).not.toContain("## New proposals");
  });

  it("retains both printable outputs when a Composite has an incompatible edit", () => {
    const e = published(withProposals(s, [recommended("2", 2, "Change A."), recommended("4", 4, "Change B.")]));
    expect(e.composite).toEqual({ included: false, reason: expect.stringMatching(/conflict with each other/) });
    for (const kind of ["report", "notice"] as const) {
      expect(editionOutput(e, kind, false)).toContain("Change A.");
      expect(editionOutput(e, kind, false)).toContain("Change B.");
    }
  });

  it("distinguishes reorder, renumber and wording changes by stable working ID", () => {
    const a = recommended("2", 2, "Old wording.", { reportNumber: "2" });
    const b = recommended("4", 4, "Unchanged wording.", { reportNumber: "4" });
    const omit = { composite: { included: false as const, reason: "For separate consideration." } };
    const before = published(withProposals(s, [a, b], ["2", "4"]), omit);
    const after = published(
      withProposals(s, [{ ...a, reportNumber: "1", edits: { [doc(s)]: [[0, 1, ["New wording."]]] } }, b], ["4", "2"]),
      omit,
    );
    expect(diffEditions(before, after)).toMatchObject({
      added: [],
      removed: [],
      reordered: true,
      changed: [{ id: "2", reasons: ["renumbered", "wording revised"] }],
    });
    expect(editionOutput(before, "report", false)).toContain("Old wording.");
    expect(editionOutput(after, "report", false)).toContain("New wording.");
  });

  it("tells apart the same word changed in the first or the second of two identical sentences, live and published", () => {
    const text = "## Article IV – Meetings\n### Section 2. Voting\nMembers may vote.\nOfficers are elected.\nMembers may vote.";
    const set = { ...s, documents: [{ ...s.documents[0]!, base: { ...s.documents[0]!.base, text } }, ...s.documents.slice(1)] };
    const change = (line: number) => recommended("2", 2, "", { edits: { [doc(s)]: [[line, line + 1, ["Members shall vote."]]] } });
    const [first, second] = [2, 4].map((line) => withProposals(set, [change(line)]));
    const live = [first, second].map((x) => packageEntries(x!)[0]?.passages[0]?.statement);
    expect(live).toEqual(
      ["first", "third"].map((n) => expect.stringContaining(`striking out “may” and inserting “shall” in the ${n} sentence.`)),
    );
    const notices = [first, second].map((x) => editionOutput(published(x!), "notice", false));
    for (const [i, n] of ["first", "third"].entries())
      expect(notices[i]).toContain(`striking out “may” and inserting “shall” in the ${n} sentence.`);
    expect(notices[0]).not.toContain("third sentence");
  });
});

describe("standingOf", () => {
  const s = birthdayParty();
  const ids = (list: SnapProposal[]) => list.map((p) => p.id);
  const held = (to: string): Partial<SnapProposal> => ({
    stateHistory: [{ id: "1", event: "held-over", by: "Chair", date: "2026-12-01", to }],
  });
  it("counts top-level proposals by what the committee has done with them", () => {
    const now = standingOf(
      withProposals(s, [
        recommend(mk(s, "a", 1, "A"), "ratify"),
        recommend(mk(s, "b", 2, "B")),
        recommend(mk(s, "c", 3, "C")),
        recommend(mk(s, "no", 4, "No"), "rejected"),
        mk(s, "d", 5, "D"),
        mk(s, "e", 6, "E", { locked: true }),
        mk(s, "f", 7, "F", held("2999-01-03")),
        mk(s, "g", 8, "G", held("2026-12-02")),
        mk(s, "b.a1", 9, "Amendment", { parentId: "b" }),
        recommend(mk(s, "c.a1", 10, "Amendment", { parentId: "c" }), "adopted"),
        mk(s, "w", 11, "W", { state: "closed", stateHistory: [{ id: "1", event: "withdraw", by: "Chair", date: "2026-12-01" }] }),
      ]),
    );
    expect(now.inReport.map((g) => [g.label, ids(g.proposals)])).toEqual([
      ["Recommended", ["b", "c"]],
      ["To ratify", ["a"]],
    ]);
    expect(ids(now.undecided)).toEqual(["d", "e", "g"]); // g's date has passed, so it is waiting again
    expect(ids(now.amendments)).toEqual(["b.a1"]); // an undecided amendment is outstanding too
    expect(ids(now.voting)).toEqual(["e"]);
    expect(now.held.map(({ p, to }) => [p.id, to])).toEqual([["f", "2999-01-03"]]);
  });
  it("leaves out a status nothing has reached", () => {
    expect(standingOf(withProposals(s, [mk(s, "d", 1, "D")])).inReport).toEqual([]);
  });
});

describe("publishChecklist", () => {
  const s = birthdayParty();
  const pkgStatus = s.config.statuses.find((x) => x.in_package)!.id;
  const inPkg = (id: string, number: number, text = id.toUpperCase(), extra: Partial<SnapProposal> = {}) =>
    mk(s, id, number, text, { status: pkgStatus, ...extra });
  const run = (set: SetSnapshot, picks: Record<string, Record<string, string>> = {}, chosen?: string[], snap?: Snapshot) =>
    publishChecklist(
      set,
      packageEntries(set),
      illustratedReport(set, { ids: packageList(set).map((p) => p.id), blanks: {} }),
      picks,
      chosen,
      snap,
    );
  const sorted = (groups: string[][]) => groups.map((g) => [...g].sort());

  it("names package proposals that change the same words, and those whose wording cannot be verified", () => {
    const list = run(withProposals(s, [inPkg("a", 1), inPkg("b", 2)]));
    expect(sorted(list.overlaps)).toEqual([["a", "b"]]);
    expect(list.alternatives).toEqual([]);
    expect(list.wording.map((w) => [w.p.id, w.problem])).toEqual([
      ["a", "No standing decision recorded"],
      ["b", "No standing decision recorded"],
    ]);
  });
  it("does not ask to settle an amendment its parent already holds, unless its vote is open", () => {
    const kid = (extra: Partial<SnapProposal> = {}) => mk(s, "a1", 2, "A1", { parentId: "a", ...extra });
    const behind = { onto: "a", result: "empty" } as const;
    const unsettled = (p: SnapProposal) => run(withProposals(s, [inPkg("a", 1), p])).unsettled.map((x) => x.p.id);
    expect(unsettled(kid())).toEqual(["a1"]);
    expect(unsettled(kid({ behind }))).toEqual([]);
    expect(unsettled(kid({ behind, locked: true }))).toEqual(["a1"]);
  });
  it("treats declared alternatives as a choice, settled once the illustration holds only one", () => {
    const set = withProposals(s, [inPkg("a", 1, "A", { alternatives: ["b"] }), inPkg("b", 2)]);
    const list = run(set);
    expect(list.overlaps).toEqual([]);
    expect(sorted(list.alternatives)).toEqual([["a", "b"]]);
    expect(run(set, {}, ["a"]).alternatives).toEqual([]);
    expect(sorted(run(set, {}, ["a", "b"]).alternatives)).toEqual([["a", "b"]]);
  });
  it("counts declared alternatives that do not overlap in text", () => {
    const apart = inPkg("b", 2, "B", { edits: { [doc(s)]: [[2, 3, ["B"]]] } as never });
    expect(sorted(run(withProposals(s, [inPkg("a", 1, "A", { alternatives: ["b"] }), apart])).alternatives)).toEqual([["a", "b"]]);
  });
  it("lists a blank with candidates until a pick fills it", () => {
    const set = withProposals(s, [
      inPkg("a", 1, "A", { blanks: { n: { label: "Amount", candidates: ["1", "2"] }, none: { label: "Free", candidates: [] } } }),
    ]);
    expect(run(set).blanks.map((b) => [b.p.id, b.names])).toEqual([["a", ["n (Amount)"]]]);
    expect(run(set, { a: { n: "1" } }).blanks).toEqual([]);
    expect(run(set, { a: { n: "invented" } }).blanks.map((b) => b.names)).toEqual([["n (Amount)"]]);
  });
  it("counts a signed minority report apart, never as still to decide, unless the set bars them", () => {
    const snap = { minorityReport: { allowed: true, minSigners: 1 } } as unknown as Snapshot;
    const report = (signers: { name: string }[]) => mk(s, "m", 3, "M", { minorityReport: { for: "a", declaredAt: "2026-11-20", signers } });
    const undecided = (set: SetSnapshot) => [
      run(set, {}, undefined, snap).undecided.map((p) => p.id),
      standingOf(set, undefined, snap).undecided.map((p) => p.id),
    ];
    const filed = (signers: { name: string }[]) => withProposals(s, [inPkg("a", 1), report(signers)]);
    expect(undecided(filed([]))).toEqual([[], []]);
    expect(undecided(filed([{ name: "Ada" }]))).toEqual([[], []]);
    expect(standingOf(filed([{ name: "Ada" }]), undefined, snap).minority.map((p) => p.id)).toEqual(["m"]);
    expect(standingOf(filed([]), undefined, snap).minority).toEqual([]);
    const barred = filed([]);
    expect(undecided({ ...barred, config: { ...barred.config, minority_report: { allowed: false } } })).toEqual([["m"], ["m"]]);
  });
  it("names a minority report short of signers, with how many it needs, and stops nothing for it", () => {
    const snap = { minorityReport: { allowed: true, minSigners: 2 } } as unknown as Snapshot;
    const report = mk(s, "m", 3, "M", { minorityReport: { for: "a", declaredAt: "2026-11-20", signers: [{ name: "Ada" }] } });
    const list = run(withProposals(s, [inPkg("a", 1), report]), {}, undefined, snap);
    expect(list.unsigned.map((x) => [x.p.id, x.needs])).toEqual([["m", 1]]);
    expect(list.undecided).toEqual([]);
  });
  it("lists open amendments and top-level proposals the package leaves undecided, and no decided package item", () => {
    const set = withProposals(s, [
      inPkg("a", 1),
      mk(s, "a1", 2, "A1", { parentId: "a" }),
      mk(s, "u", 3, "U"),
      inPkg("w", 4, "W", { state: "withdrawn" }),
    ]);
    const list = run(set);
    expect(list.unsettled.map((x) => [x.p.id, x.parent, x.folds])).toEqual([["a1", "a", false]]);
    expect(list.undecided.map((p) => p.id)).toEqual(["u"]);
  });
  it("lists an open amendment to a proposal outside the package as undecided too", () => {
    const list = run(withProposals(s, [inPkg("a", 1), mk(s, "u", 3, "U"), mk(s, "u1", 5, "U1", { parentId: "u" })]));
    expect(list.unsettled).toEqual([]);
    expect(list.undecided.map((p) => p.id)).toEqual(["u", "u1"]);
  });
  it("files a proposal held over to a later date apart from the ones with no recorded decision, and lets a past hold lapse", () => {
    const hold = (to: string) => [{ id: "1", event: "held-over" as const, by: "Chair", date: "2026-11-01", to }];
    const set = withProposals(s, [
      inPkg("a", 1),
      mk(s, "h", 2, "H", { stateHistory: hold("2099-01-14") }),
      mk(s, "old", 3, "Old", { stateHistory: hold("2000-01-14") }),
      mk(s, "u", 4, "U"),
    ]);
    const list = run(set);
    expect(list.heldOver.map((x) => [x.p.id, x.to])).toEqual([["h", "2099-01-14"]]);
    expect(list.undecided.map((p) => p.id)).toEqual(["old", "u"]);
  });
  it("lists an adopted amendment still to fold into its package parent", () => {
    const adopted = {
      locked: true,
      status: "adopted",
      statusHistory: [{ id: "x", status: "adopted", boundRev: 1 }],
    } as Partial<SnapProposal>;
    const set = withProposals(s, [inPkg("a", 1), mk(s, "a1", 2, "A1", { parentId: "a", ...adopted })]);
    expect(run(set).unsettled.map((x) => [x.p.id, x.parent, x.folds])).toEqual([["a1", "a", true]]);
  });
  it("keeps an overlap listed whatever the illustration holds, and files a declared pair inside a three-way overlap once", () => {
    const set = withProposals(s, [inPkg("a", 1, "A", { alternatives: ["b"] }), inPkg("b", 2), inPkg("c", 3)]);
    const list = run(set, {}, ["a"]);
    expect(sorted(list.overlaps)).toEqual([["a", "b", "c"]]);
    expect(list.alternatives).toEqual([]);
  });
});

it("keeps in a frozen edition that an earlier decision said what became of its amendments", () => {
  const s = birthdayParty();
  s.config.statuses.push({ id: "declined", label: "Declined", applies_to: ["proposal"], decided: true });
  const status = s.config.statuses.find((x) => x.in_package)!.id;
  const p = recommend(mk(s, "A", 1, "Wording.", { considerationHistory: [], behind: undefined }), status);
  const earlier = { id: "0", status: "declined", withoutObjection: true, asAmended: true, ...binding(p.revision, p.blanks) };
  const reopening = { id: "2", status: "declined", reconsiders: "0" };
  const set = withProposals(s, [{ ...p, statusHistory: [earlier, reopening, ...p.statusHistory] }]);
  const data = { ...(JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot), sets: [set] };
  const frozen = freezeEdition(data, {
    set: s.id,
    expectedRevision: 1,
    slug: "draft-1",
    title: "Packet",
    date: "2026-11-19",
    designation: "draft",
    composite: { included: true },
  });
  if (!frozen.ok) throw new Error(JSON.stringify(frozen.problems));
  const item = frozen.payload.proposals[0]!;
  expect(editionDecisionLines(item, item.statusHistory[0]!)[0]).toContain("without objection · with its amendments");
});

describe("what an item says beside itself", () => {
  const s = birthdayParty();
  const status = s.config.statuses.find((x) => x.in_package)!.id;
  s.config.statuses.push({ id: "declined", label: "Declined", applies_to: ["proposal"], decided: true });
  const decided = (id: string, number: number, text: string, as = status, extra: Partial<SnapProposal> = {}) =>
    recommend(mk(s, id, number, text, { considerationHistory: [], behind: undefined, ...extra }), as);

  it("names the other recommended proposals that change the same provision", () => {
    const set = withProposals(s, [decided("a", 1, "A"), decided("b", 2, "B"), decided("c", 3, "C", "declined")]);
    expect(alsoLine(set, set.proposals[0]!)).toMatch(/^Also changes this \w+: #b\.$/);
    // Where the item names its competing versions itself, they are not named again.
    const rivals = withProposals(s, [decided("a", 1, "A", status, { alternatives: ["b"] }), decided("b", 2, "B")]);
    expect(alsoLine(rivals, rivals.proposals[0]!)).toMatch(/#b\.$/);
    expect(alsoLine(rivals, rivals.proposals[0]!, { rivals: false })).toBeUndefined();
    const alone = withProposals(s, [decided("a", 1, "A"), decided("c", 3, "C", "declined")]);
    expect(alsoLine(alone, alone.proposals[0]!)).toBeUndefined();
  });

  it("names each place shared where the item changes more than one, and the amendments to it still to decide", () => {
    const text = "# Rules\n\n## Article I\n\n### 1. Shed\n\nOne.\n\n### 2. Gate\n\nTwo.\n";
    const court = { ...s, documents: [{ ...s.documents[0]!, base: { ...s.documents[0]!.base, text } }] } as SetSnapshot;
    const at = (edits: Array<[number, number, string[]]>) => ({ edits: { [doc(s)]: edits } }) as Partial<SnapProposal>;
    const both = decided(
      "a",
      1,
      "",
      status,
      at([
        [6, 7, ["Uno."]],
        [10, 11, ["Dos."]],
      ]),
    );
    const set = withProposals(court, [both, decided("b", 2, "", status, at([[10, 11, ["Deux."]]]))]);
    expect(alsoLine(set, set.proposals[0]!)).toBe("Also changed by: #b at Art. I §2.");
    expect(alsoLine(set, set.proposals[1]!)).toBe("Also changes this section: #a.");

    const amendment = (id: string) => mk(s, id, 3, "", { ...at([[6, 7, [id]]]), parentId: "a", considerationHistory: [] });
    const one = withProposals(court, [both, amendment("a.a1")]);
    expect(waitingAmendmentsLine(one, both)).toBe("An amendment is not yet decided: #a.a1.");
    const two = withProposals(court, [both, amendment("a.a1"), amendment("a.a2")]);
    expect(waitingAmendmentsLine(two, both)).toBe("Amendments are not yet decided: #a.a1, #a.a2.");
    expect(waitingAmendmentsLine(set, both)).toBeUndefined();
  });

  it("says which recommended proposal a declined one was a competing version of", () => {
    const set = withProposals(s, [decided("w", 1, "W"), decided("q", 2, "Q", "declined", { alternatives: ["w"] })]);
    expect(notRecommended(set).map((x) => [x.p.id, x.competes])).toEqual([["q", ["w"]]]);
  });

  it("words a vote to hear an item only if there is time with its own count", () => {
    const vote = { id: "1", decision: "d", question: "Hear it last?", placement: "reserve" as const, boundRev: 1, by: "Chair" };
    expect(reserveLine({ ...vote, carried: true, date: "2026-12-30", tally: { yes: 7, no: 1, abstain: 0 } })).toBe(
      "Only if there is time · carried, 7 yes, 1 no, 0 abstain · 30 Dec 2026",
    );
    expect(reserveLine({ ...vote, carried: false })).toBe("Only if there is time · did not carry");
  });

  it("lists the items whose explanation was written before the committee changed their wording", () => {
    const why = s.config.template.find((t) => t.role === "rationale")!.heading;
    const body = [{ heading: why, text: "The committee should choose." }];
    const agreed = [{ id: "g", action: "agree" as const, boundRev: 2, fromRev: 1, by: "Chair", date: "2026-12-30" }];
    const item = (extra: Partial<SnapProposal>) => decided("a", 1, "A", status, { body, ...extra });
    const listed = (p: SnapProposal, more: SnapProposal[] = []) => reasonsBeforeChange(withProposals(s, [p, ...more])).map((x) => x.id);
    expect(listed(item({}))).toEqual([]);
    expect(listed(item({ considerationHistory: agreed, wordingRevision: 2 }))).toEqual(["a"]);
    // The author has saved wording since, with the explanation in front of them.
    expect(listed(item({ considerationHistory: agreed, wordingRevision: 3 }))).toEqual([]);
    expect(listed(item({}), [mk(s, "a.a1", 2, "B", { parentId: "a", state: "closed", folded: true })])).toEqual(["a"]);
    const p = item({ considerationHistory: agreed, wordingRevision: 2 });
    const [decision] = p.statusHistory;
    const accepted = { id: "1", heading: why, text: "Chosen: 21.", decision: decision!.id, revision: decision!.boundRev! };
    expect(
      listed({ ...p, rationales: [{ ...accepted, acceptedBy: "Chair", acceptedAt: "2026-12-30", submittedBy: "Chair" } as never] }),
    ).toEqual([]);
  });

  it("names each item in the change list by its title", () => {
    const edition = (ids: string[]) =>
      ({
        package: ids,
        documents: [],
        proposals: ids.map((id) => ({ id, title: `Title of ${id}`, edits: {}, body: [], statusHistory: [], blanks: {} })),
      }) as unknown as EditionDoc;
    const older = { ...edition(["A"]), declined: [] };
    const newer = { ...edition(["B"]), declined: [{ id: "Q", title: "Sixty days", statusLabel: "Declined" }] };
    expect(changeLines(diffEditions(older, newer))).toEqual([
      "#B — Title of B: added",
      "#A — Title of A: removed",
      "#Q — Sixty days: not recommended",
    ]);
  });
});
