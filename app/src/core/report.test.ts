import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { SetSnapshot, SnapProposal, Snapshot } from "./snapshot";
import { splitlines } from "./merge/merge";
import { behindInPackage, conflictMap, conflictPairs, conflictsWith, moveId, packageEntries, packageList, reportList, publicationFieldProblems } from "./report";

const lpo = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find((s) => s.id === "lpo")!;

const lpNational = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find((s) => s.id === "lp-national")!;

const doc = (s: SetSnapshot) => s.documents[0]!.id;
// A proposal that replaces base line 0..1 of the first document with `text`; two of them on the same line hard-conflict.
const mk = (s: SetSnapshot, id: string, number: number, text: string, extra: Partial<SnapProposal> = {}): SnapProposal =>
  ({ ...s.proposals[0]!, id, number, state: "open", parentId: undefined, status: "draft", statusHistory: [], stateHistory: [], edits: { [doc(s)]: [[0, 1, [text]]] }, ...extra }) as unknown as SnapProposal;
const withProposals = (s: SetSnapshot, proposals: SnapProposal[], report_order?: string[]): SetSnapshot =>
  ({ ...s, proposals, config: { ...s.config, report_order } }) as SetSnapshot;

describe("report order", () => {
  const s = lpo();
  const three = [mk(s, "a", 3, "A"), mk(s, "b", 1, "B"), mk(s, "c", 2, "C")];

  it("puts listed ids first in listed order, then the rest by number", () => {
    expect(reportList(withProposals(s, three, ["a"])).map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(reportList(withProposals(s, three, ["c", "a"])).map((p) => p.id)).toEqual(["c", "a", "b"]);
  });
  it("is all open top-level by number with no report_order", () => {
    expect(reportList(withProposals(s, three)).map((p) => p.id)).toEqual(["b", "c", "a"]);
  });
  it("ignores unknown, withdrawn and non-open ids and omits amendments", () => {
    const list = [...three, mk(s, "w", 4, "W", { state: "withdrawn" }), mk(s, "k", 5, "K", { state: "closed" }), mk(s, "amd", 6, "M", { parentId: "a" })];
    expect(reportList(withProposals(s, list, ["zzz", "w", "k", "amd", "c"])).map((p) => p.id)).toEqual(["c", "b", "a"]);
  });
  it("moveId swaps with a neighbour and stops at the ends", () => {
    expect(moveId(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveId(["a", "b", "c"], "a", -1)).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "z", 1)).toEqual(["a", "b", "c"]);
  });
});

describe("conflict counts", () => {
  const s = lpo();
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
  it("runs over the largest fixture well inside a second (O(n²) merges; ~15 open proposals)", () => {
    const t = performance.now();
    conflictMap(lpo());
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it("counts each pair once", () => {
    expect(conflictPairs(new Map([["a", ["b"]], ["b", ["a"]]]))).toBe(1);
  });
  it("conflictsWith is false for selected ids and true for an unselected conflicting one", () => {
    expect(conflictsWith(map, "b", ["a"])).toBe(true);
    expect(conflictsWith(map, "a", ["a"])).toBe(false);
    expect(conflictsWith(map, "far", ["a"])).toBe(false);
  });
});

describe("the package", () => {
  const s = lpo();
  const pkgStatus = s.config.statuses.find((x) => x.in_package)!.id;
  const inPkg = (id: string, number: number, extra: Partial<SnapProposal> = {}) => mk(s, id, number, id.toUpperCase(), { status: pkgStatus, ...extra });

  it("lists package members in report order with an amendment right after its ancestor; drops withdrawn, closed and others", () => {
    const set = withProposals(s, [
      inPkg("a", 1), inPkg("b", 2), inPkg("a1", 3, { parentId: "a" }), inPkg("w", 4, { state: "withdrawn" }), inPkg("k", 5, { state: "closed" }), mk(s, "n", 6, "N"),
    ], ["b", "a"]);
    expect(packageList(set).map((p) => p.id)).toEqual(["b", "a", "a1"]);
  });
  it("leaves out an amendment whose ancestor is withdrawn or closed", () => {
    const set = withProposals(s, [inPkg("a", 1, { state: "withdrawn" }), inPkg("a1", 2, { parentId: "a" }), inPkg("k", 3, { state: "closed" }), inPkg("k1", 4, { parentId: "k" }), inPkg("ok", 5)]);
    expect(packageList(set).map((p) => p.id)).toEqual(["ok"]);
  });
  it("states no amendment for an edit that changes nothing", () => {
    const line = splitlines(s.documents[0]!.base.text)[0]!;
    const set = withProposals(s, [inPkg("a", 1, { edits: { [doc(s)]: [[0, 1, [line]]] } as never })]);
    expect(packageEntries(set)[0]!.passages).toEqual([]);
  });
  it("is empty when no status puts anything in the package", () => {
    const none = { ...s, proposals: [inPkg("a", 1)], config: { ...s.config, statuses: s.config.statuses.map((x) => ({ ...x, in_package: false })) } } as SetSnapshot;
    expect(packageList(none)).toEqual([]);
    expect(packageEntries(none)).toEqual([]);
  });
  it("behindInPackage returns only behind package members", () => {
    const set = withProposals(s, [inPkg("a", 1), inPkg("b", 2, { behind: { onto: "adopted", result: "rebased" } })]);
    expect(behindInPackage(set).map((p) => p.id)).toEqual(["b"]);
  });
  it("takes the decision from the standing entry, not a reconsidered one", () => {
    const e = (id: string, extra = {}) => ({ id, status: pkgStatus, date: "2026-03-01", ...extra });
    const set = withProposals(s, [inPkg("a", 1, { locked: true, statusHistory: [e("1", { tally: { yes: 1, no: 0, abstain: 0 } }), e("2", { reconsiders: "1" }), e("3", { tally: { yes: 5, no: 2, abstain: 0 } })] as never })]);
    expect(packageEntries(set)[0]!.decision?.id).toBe("3");
  });
  it.each([["lpo", lpo], ["lp-national", lpNational]])("builds a formal statement for every edit in %s", (_n, load) => {
    const set0 = load();
    const status = set0.config.statuses.find((x) => x.in_package)!.id;
    const set = { ...set0, proposals: set0.proposals.map((p) => (p.state === "open" && !p.parentId ? { ...p, status } : p)) } as SetSnapshot;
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
        expect(mine.map((x) => x.current)).toEqual(edits.map((e) => splitlines(d.base.text).slice(e[0], e[1])));
      }
    }
  });
});


it("requires exact nonempty report headings only on top-level package entries", () => {
  const set = lpo();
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
    { id: "B", headings: ["Justification"] }, { id: "A", headings: ["Justification"] },
  ]);
});

it("states the standalone consequential change without changing B's adopted target", async () => {
  const { default: fixture } = await import("../../../fixtures/structural-numbering.json");
  const s = lpo();
  s.documents[0]!.base.text = fixture.base.join("\n");
  const set = withProposals(s, ["A", "B"].map((id, i) => mk(s, id, i + 1, "", {
    status: "recommended", edits: { bylaws: fixture.edits[id as "A" | "B"] } as unknown as SnapProposal["edits"],
  })));
  const [a, b] = packageEntries(set);
  expect(a?.passages[0]?.statement).toContain("Renumber Sections 4 and 5 as Sections 5 and 6, respectively.");
  expect(a?.passages.flatMap(p => p.proposed)).toContain("### Sec. 4. Registration");
  expect(b?.passages[0]?.statement).toContain("Section 4");
  expect(b?.passages[0]?.statement).not.toContain("Renumber");
});

it("states where a heading is inserted within a passage", () => {
  const s = lpo();
  s.documents[0]!.base.text = "## Article I\n### Section 1\nFirst paragraph.\n\nLast paragraph.\n### Section 2\nClosing paragraph.";
  const a = mk(s, "A", 1, "", { status: "recommended", edits: { bylaws: [[3, 3, ["### A new heading", "New wording."]]] } });
  const text = packageEntries(withProposals(s, [a]))[0]?.passages[0]?.statement;
  expect(text).toContain("after the sentence “First paragraph.”");
  expect(text).not.toContain("before Article I, Section 2");
});
