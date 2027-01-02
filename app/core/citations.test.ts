import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { citedElsewhere, citesOf, citingWords, ownEdits, refsIn, unitsTouched } from "./citations";
import { articlesTouched, articleToken, placeOf } from "./compute";
import { splitlines, type Edit } from "./merge/merge";
import type { SetSnapshot, Snapshot } from "./snapshot";

const PARTY = (
  JSON.parse(readFileSync(fileURLToPath(new URL("../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot
).sets.find((s) => s.id === "birthday-party")!;

/** A set of these documents: id (also the title) and lines. */
const setOf = (docs: Record<string, string[]>, structure?: unknown): SetSnapshot =>
  ({
    id: "s",
    config: { documents: Object.keys(docs).map((id) => ({ id, title: id, structure })) },
    documents: Object.entries(docs).map(([id, lines]) => ({ id, base: { sha: id, text: lines.join("\n") } })),
    proposals: [],
  }) as unknown as SetSnapshot;

const BYLAWS = [
  "## Article I – Name", // 0
  "The name.",
  "## Article II – Members", // 2
  "Members are listed.",
  "### Section 1. Who", // 4
  "Anyone may join.",
  "### Section 2. Dues", // 6
  "Dues are set under Section 1 and this Section 2.",
  "### Section 3. Leaving", // 8
  "A member may leave.",
  "### Section 4. Return", // 10
  "A member may return.",
  "## Article III – Board", // 12
  "### Section 1. Powers", // 13
  "As provided in Article II, Section 2, the board collects dues.",
  "### Section 2. Limits", // 15
  "Nothing here changes Article II.",
  "### Section 3. Review", // 17
  "The board reviews Articles I, II, and III.",
  "### Section 4. Rolls", // 19
  "Sections 2 through 4 of Article II apply to the rolls.",
];
const RULES = ["## Rule 1", "Dues follow Article II, Section 2 of the Bylaws.", "See Rule 2.", "## Rule 2", "Plain."];
const SET = setOf({ Bylaws: BYLAWS, Rules: RULES });
const line = (n: number, text = "New."): Edit => [n, n + 1, [text]];
const cited = (edits: Edit[], edited = edits, doc = "Bylaws", set = SET) =>
  citedElsewhere(set, [{ doc, edits }], [{ doc, edits: edited }]).map((r) => (r.doc === doc ? r.line : `${r.doc}:${r.line}`));

describe("refsIn", () => {
  const read = (text: string) => refsIn(text).map((r) => [r.text, text.slice(r.start, r.end), ...(r.through ? [r.through.text] : [])]);
  it("reads a section with its article, before or after", () => {
    expect(read("See Section 2 of Article VII.")).toEqual([["Article VII, Section 2", "Section 2 of Article VII"]]);
    expect(read("See § 2(a) of Art. VII.")).toEqual([["Article VII, Section 2", "§ 2(a) of Art. VII"]]);
    expect(read("See Article II, Section 3(b).")).toEqual([["Article II, Section 3", "Article II, Section 3(b)"]]);
    expect(read("Sections 3 and 4 of Article II")).toEqual([
      ["Article II, Section 3", "Sections 3 and 4 of Article II"],
      ["Article II, Section 4", "Sections 3 and 4 of Article II"],
    ]);
  });
  it("reads a list in capitals, and no number in its AND", () => {
    expect(read("SECTIONS 3 AND 4").map(([text]) => text)).toEqual(["Section 3", "Section 4"]);
  });
  it("reads a very long line of lists quickly", () => {
    const began = performance.now();
    expect(refsIn("Sections 1, 2 ".repeat(5000))).toHaveLength(10000);
    expect(performance.now() - began).toBeLessThan(500);
  });
  it("reads a number written as a word only where it is one", () => {
    expect(read("See Article Two, Section 3, Article Twenty-one and Articles One and Three.").map(([text]) => text)).toEqual([
      "Article Two, Section 3",
      "Article Twenty-one",
      "Article One",
      "Article Three",
    ]);
    for (const prose of [
      "The chair may rule one way or the other.",
      "No rule ten years old binds, nor a rule two thirds of members adopt.",
      "It is under section one hundred, and plank one is void.",
      "Under Article One Hundred of the code.",
      "Article Sixteenth is void.",
    ])
      expect([prose, read(prose)]).toEqual([prose, []]);
    expect(read("See Section 3 and one other.").map(([text]) => text)).toEqual(["Section 3"]);
  });
  it("marks each through or to pair of a list", () => {
    expect(read("Article II, Sections 2 through 4")).toEqual([
      ["Article II, Section 2", "Article II, Sections 2 through 4", "Article II, Section 4"],
      ["Article II, Section 4", "Article II, Sections 2 through 4"],
    ]);
    expect(read("Articles II to IV and VI").map(([text, , through]) => [text, through])).toEqual([
      ["Article II", "Article IV"],
      ["Article IV", undefined],
      ["Article VI", undefined],
    ]);
  });
});

describe("citedElsewhere", () => {
  it("finds a section cited from another article and another document, its article's citations, lists and ranges", () => {
    expect(cited([line(7)])).toEqual([14, 16, 18, 20, "Rules:1"]);
  });
  it("leaves out a line inside the changed unit, and keeps a sibling's", () => {
    // Section 2 cites Section 1 and itself: a change to Section 1 finds it, a change to Section 2 does not.
    expect(cited([line(5)])).toEqual([7, 16, 18]);
    expect(cited([line(7)])).not.toContain(7);
    // Section 3 of Article III cites Article III: a change to Section 1 finds it, a change to Section 3 does not.
    expect(cited([line(14)])).toEqual([18]);
    expect(cited([line(18)])).toEqual([]);
  });
  it("does not carry a change to an article's own text down to its sections", () => {
    expect(cited([line(3)])).toEqual([16, 18]);
  });
  it("reads a range as every section in it", () => {
    expect(cited([line(9)])).toContain(20);
    expect(cited([line(5)])).not.toContain(20);
  });
  it("reads a mixed range of articles, and its ends alone when one is not there", () => {
    const articles = ["I", "II", "III", "IV", "V", "VI"].flatMap((n) => [`## Article ${n}`, "Text."]);
    const on = (citation: string) =>
      ["I", "II", "III", "IV", "V", "VI"].filter(
        (_, i) => cited([line(i * 2 + 1)], [], "A", setOf({ A: articles, B: ["## Rule 1", `${citation} of the A.`] })).length > 0,
      );
    expect(on("Articles II to IV and VI")).toEqual(["II", "III", "IV", "VI"]);
    expect(on("Articles II through IX")).toEqual(["II"]);
  });
  it("finds nothing for a section nobody cites", () => {
    expect(cited([line(4)], [], "Rules")).toEqual([2]);
    expect(cited([line(1)], [], "Rules")).toEqual([]);
  });
  it("takes a new section as a change to its article, and a new article as none", () => {
    expect(cited([[12, 12, ["### Fees", "Text.", ""]]])).toEqual([16, 18]);
    expect(cited([[12, 12, ["", "## Article on fees", "### One", "Text."]]])).toEqual([]);
  });
  it("takes a strike from the blank line above as the struck section, not the one before", () => {
    const set = setOf({
      A: [
        "## Article I",
        "### Section 1",
        "x",
        "",
        "### Section 2",
        "y",
        "## Article II",
        "See Article I, Section 1.",
        "See Article I, Section 2.",
      ],
    });
    expect(cited([[3, 6, []]], undefined, "A", set)).toEqual([8]);
  });
  it("leaves out a citing line the draft already changes", () => {
    expect(cited([line(7)], [line(7), line(14)])).toEqual([16, 18, 20, "Rules:1"]);
    // An insertion beside it replaces no wording.
    expect(cited([line(7)], [line(7), [14, 14, ["More."]]])).toContain(14);
  });
  it("lists a line once, however many changes reach it", () => {
    expect(cited([line(5), line(7), line(9)]).filter((n) => n === 18)).toHaveLength(1);
  });
  it("reads a Section and Plank document", () => {
    const structure = { level1: "Section", level2: "Plank" };
    const set = setOf(
      { P: ["## Section 1", "### Plank 1", "a", "### Plank 2", "As Plank 1 says.", "## Section 2", "### Plank 3", "Planks 1 through 3."] },
      structure,
    );
    expect(cited([line(2)], undefined, "P", set)).toEqual([4, 7]);
  });
  it("finds the one place that cites Article IV, Section 7 of the fixture", () => {
    const at = (text: string) => splitlines(PARTY.documents[0]!.base.text).findIndex((l) => l.includes(text));
    const edits = [line(at("The charge shall be stated in writing"))];
    const rows = citedElsewhere(PARTY, [{ doc: "bylaws", edits }], [{ doc: "bylaws", edits }]);
    expect(rows).toEqual([{ doc: "bylaws", line: at("Every disciplinary case under"), cites: "Article IV, Section 7" }]);
    expect(placeOf(PARTY, "bylaws", rows[0]!.line, false)).toBe("Art. IX §4");
  });
});

describe("unitsTouched", () => {
  it("agrees with articlesTouched, new headings apart", () => {
    const lines = ["Opening.", "", "## Article I", "a", "", "### One", "b", "", "### Two", "c", "", "## Article II", "", "### Three", "d"];
    const name = (n: number, mark: string) => (n >= 0 ? lines[n]!.slice(mark.length) : "");
    for (let i = 0; i <= lines.length; i++)
      for (let j = i; j <= lines.length; j++)
        for (const rep of [[], ["x"], ["", "### New", "x"], ["", "## New", "x"]]) {
          const units = unitsTouched(lines, [[i, j, rep]]).filter((u) => u.unit !== null);
          const said = units.map(({ unit, hits }) => {
            const section = lines[unit!]!.startsWith("### ");
            const article = section ? (hits[1] ?? -1) : unit!;
            return { article: article < 0 ? "" : articleToken(lines[article]!), section: section ? name(unit!, "### ") : "" };
          });
          const adds = i === j && /^## |^### /.test(rep[1] ?? "");
          const want = adds ? [] : articlesTouched(lines, [[i, j, rep]]).filter((t) => t.article || t.section);
          expect(said, JSON.stringify([i, j, rep])).toEqual(want.map(({ article, section }) => ({ article, section })));
        }
  });
});

describe("ownEdits", () => {
  const base = [...Array(200).fill("Line."), "", "## Next", "Text."] as string[];
  it("knows the parent's insertion where the diff placed it beside another repeated line", () => {
    const parent: Edit = [201, 201, ["### PPP heading", "", "PPP text.", ""]];
    const child: Edit = [200, 200, ["", "### PPP heading", "", "PPP text."]];
    expect(ownEdits(base, [child], [parent])).toEqual([]);
    expect(ownEdits(base, [child, [202, 203, ["Mine."]]], [parent])).toEqual([[202, 203, ["Mine."]]]);
  });
  it("knows the parent's deletion of one of two repeated lines", () => {
    expect(ownEdits(["a", "", "b", "", "c"], [[1, 3, []]], [[2, 4, []]])).toEqual([]);
  });
  it("counts nothing for adopted wording put back, and everything with no parent", () => {
    expect(ownEdits(base, [], [[202, 203, ["Theirs."]]])).toEqual([]);
    expect(ownEdits(base, [[202, 203, ["Mine."]]], undefined)).toHaveLength(1);
  });
});

describe("citingWords", () => {
  const words = (text: string) => {
    const set = setOf({ A: ["## Article I", "x", "## Article II", text] });
    return citingWords(set, citedElsewhere(set, [{ doc: "A", edits: [line(1)] }], [])[0]!);
  };
  it("reads as plain words, blanks included", () => {
    expect(words("- Under **Article I** the [board](https://a.example) pays _all_ of [[amount]].")).toMatch(
      /^Under Article I the board pays all of \[[^[\]]*\]\.$/,
    );
    expect(words("Article I [[amount]]")).not.toContain("[[");
  });
  it("cuts a long line around the citation", () => {
    const got = words(`${"before ".repeat(100)}Article I ${"after ".repeat(100)}`);
    expect(got).toMatch(/^…before .*Article I after .*…$/);
    expect(got.length).toBeLessThan(300);
  });
  it("reads a hostile line quickly", () => {
    const began = performance.now();
    words(`Article I ${"[".repeat(20000)}${"_".repeat(20000)}${"*".repeat(20000)}`);
    expect(performance.now() - began).toBeLessThan(1000);
  });
});

describe("citesOf", () => {
  const at = (target: string) => (citesOf(SET).get(target) ?? []).map((r) => `${r.doc}:${r.line}`);
  it("counts what names the heading itself, from every document: a section is not its article, nor the other way round", () => {
    expect(at("Bylaws:6")).toEqual(["Bylaws:14", "Bylaws:20", "Rules:1"]);
    expect(at("Bylaws:2")).toEqual(["Bylaws:16", "Bylaws:18"]);
  });
  it("leaves out a line inside the heading's own unit", () => {
    const set = setOf({ A: ["## Article I", "Article I applies.", "### Section 1.", "Section 1 and Article I apply."] });
    expect(citesOf(set).size).toBe(0);
  });
});
