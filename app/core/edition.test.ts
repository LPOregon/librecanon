import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { freezeEdition, recordChanges, type ClosingItem, type EditionExtras, type PublishEditionInput } from "./edition";
import { editionDocx, editionOutput } from "./editionOutput";
import { splitlines } from "./merge/merge";
import { changeLines, diffEditions, heldByDate } from "./report";
import type { EditionDoc, SetSnapshot, SnapProposal, Snapshot, StatusEntry } from "./snapshot";

const s = (JSON.parse(readFileSync(new URL("../public/data/snapshot.json", import.meta.url), "utf8")) as Snapshot).sets.find(
  (x) => x.id === "birthday-party",
)!;
const doc = s.documents[0]!;
const status = s.config.statuses.find((x) => x.in_package)!.id;
const decisionNote = "Chair's private note";

const bound = (lines: string[]) => ({
  boundRev: 1,
  baseShas: {},
  blanks: {},
  edits: { [doc.id]: { baseSha: doc.base.sha, edits: [[0, 1, lines]] as [number, number, string[]][] } },
});
const proposal = (id: string, number: number, lines: string[], extra: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    ...s.proposals[0]!,
    id,
    number,
    title: `Item ${id}`,
    state: "open",
    parentId: undefined,
    status,
    locked: true,
    reportNumber: undefined,
    considerationHistory: [],
    behind: undefined,
    minorityReport: undefined,
    stateHistory: [],
    edits: { [doc.id]: [[0, 1, lines]] },
    statusHistory: [
      { id: "1", status, boundRev: 1, wording: { boundRev: 1, baseShas: {}, blanks: {}, edits: "current" }, note: decisionNote },
    ],
    ...extra,
  }) as unknown as SnapProposal;

const request: PublishEditionInput = {
  set: s.id,
  expectedRevision: 1,
  slug: "draft-1",
  title: "Town hall packet",
  date: "2026-12-26",
  designation: "draft",
  composite: { included: false, reason: "Omitted" },
};
const published = (
  proposals: SnapProposal[],
  changes: Partial<PublishEditionInput> = {},
  set: Partial<SetSnapshot> = {},
): EditionDoc & EditionExtras => {
  const full = { ...s, ...set, proposals, config: { ...s.config, template: [], report_order: proposals.map((p) => p.id), ...set.config } };
  const input = { ...request, ...changes };
  const frozen = freezeEdition(
    {
      v: 2,
      generatedAt: "2026-12-26",
      visibility: "public",
      revision: 1,
      minorityReport: { allowed: true, minSigners: 1 },
      organization: { name: "Org" },
      easterEggs: false,
      sets: [full],
    },
    input,
  );
  if (!frozen.ok) throw new Error(JSON.stringify(frozen.problems));
  return {
    ...frozen.payload,
    set: s.id,
    slug: input.slug,
    name: input.title,
    designation: input.designation,
    publishedAt: "",
    publishedBy: "",
  };
};
const count = (text: string, part: string) => text.split(part).length - 1;

describe("what an edition prints", () => {
  const redecided = (earlier: string[]) => {
    const p = proposal("A", 1, ["Settled words."]);
    const first: StatusEntry = { id: "0", status, boundRev: 1, wording: bound(earlier) };
    return published([{ ...p, statusHistory: [first, ...p.statusHistory], decisionId: "1" } as SnapProposal]);
  };

  it("prints a re-decided item's wording once, and an earlier wording only where it differed", () => {
    const same = editionOutput(redecided(["Settled words."]), "report", false);
    expect(count(same, "Will read:")).toBe(1);
    expect(same).not.toContain("Wording as decided");
    const other = editionOutput(redecided(["Older words."]), "report", false);
    expect(other).toContain("Wording as decided then: revision 1");
    expect(other).toContain("Older words.");
  });

  it("keeps a passage with blank lines and headings inside its indented block in the Word report", () => {
    const e = published([
      proposal("A", 1, ["", "### Sec. 3. The Repair Fund", "", "The fund is kept.", ""]),
      proposal("B", 2, ["Second item."], { edits: { [doc.id]: [[2, 3, ["Second item."]]] } }),
    ]);
    const xml = new TextDecoder().decode(editionDocx(e, "report"));
    expect(count(xml, 'w:val="Heading3"')).toBe(e.proposals.length);
    expect(xml).not.toContain("### ");
  });

  it("leaves front matter out of the full text, with document headings as headings and badges on the same line", () => {
    const text = "---\ntitle: Rules\n---\n# Rules\n\n## Article I\n\nOld words.\n";
    const set = { documents: [{ ...doc, base: { ...doc.base, text } }] };
    const e = published([proposal("A", 1, [], { edits: { [doc.id]: [[7, 8, ["New words."]]] } })], { composite: { included: true } }, set);
    const md = editionOutput(e, "composite", true);
    const plain = editionOutput(e, "composite", false);
    const word = new TextDecoder().decode(editionDocx(e, "composite"));
    for (const out of [md, plain, word]) expect(out).not.toMatch(/title:|^---$/m);
    expect(plain).not.toMatch(/^#/m);
    expect(md).toContain("### Article I");
    expect(plain).toContain("Line 3: #A");
    expect(plain.split("\n").indexOf("New words.") - plain.split("\n").indexOf("Article I")).toBe(2);
  });

  it("lists what was decided against and held over at the report's end, and only there", () => {
    const e = published([
      proposal("A", 1, ["Kept."]),
      proposal("D", 2, ["No."], { status: "not-recommended", statusHistory: [{ id: "1", status: "not-recommended", date: "2026-12-01" }] }),
      proposal("H", 3, ["Later."], {
        status: "draft",
        statusHistory: [],
        locked: false,
        stateHistory: [{ id: "2", event: "held-over", by: "Chair", date: "2026-12-01", to: "2099-01-01" }],
      } as unknown as Partial<SnapProposal>),
    ]);
    expect(e.declined?.map((i) => i.id)).toEqual(["D"]);
    expect(e.held?.map((i) => i.id)).toEqual(["H"]);
    const report = editionOutput(e, "report", false);
    expect(report).toMatch(/Not recommended\n\n- #D — Item D · [^\n]+\n\nHeld over\n\n- #H — Item H · until 1 Jan 2099/);
    expect(editionOutput(e, "notice", false)).not.toContain("Held over");
  });

  it("prints no decision note, the cover note under its heading, numbered items and the meeting", () => {
    const e = published(
      [proposal("B", 2, ["Two."]), proposal("A", 1, ["One."], { edits: { [doc.id]: [[2, 3, ["One."]]] } })],
      { notes: "Send feedback to the secretary." },
      { config: { ...s.config, convention: { name: "Annual Members' Meeting", date: "2099-03-20" } } },
    );
    const report = editionOutput(e, "report", false);
    expect(report).not.toContain(decisionNote);
    expect(report.indexOf("Committee Report")).toBeLessThan(report.indexOf("Send feedback"));
    expect(report).toContain("1. #B — Item B");
    expect(report).toContain("2. #A — Item A");
    expect(report).toContain("26 Dec 2026 · for the Annual Members' Meeting, 20 Mar 2099");
  });

  it("names what changed between editions", () => {
    const a = proposal("A", 1, ["One."]);
    const b = proposal("B", 2, ["Two."], { edits: { [doc.id]: [[2, 3, ["Two."]]] } });
    const c = proposal("C", 3, ["Three."], { status: "draft", statusHistory: [] });
    const before = published([a, b, c]);
    const later = published(
      [
        b,
        a,
        { ...c, status: "not-recommended", statusHistory: [{ id: "1", status: "not-recommended", date: "2026-12-02" }] } as SnapProposal,
      ],
      { notes: "New note", date: "2026-12-27" },
    );
    expect(changeLines(diffEditions(before, later))).toEqual(
      expect.arrayContaining([
        "Cover note changed",
        "Date changed",
        "Report order changed: #B moved from 2 to 1, #A moved from 1 to 2",
        "#C not recommended",
      ]),
    );
  });
});

it("groups held-over items by the date they come back", () => {
  const items = [
    { id: "A", to: "2027-02-06" },
    { id: "B", to: "2026-12-26" },
    { id: "C", to: "2027-02-06" },
  ];
  expect(heldByDate(items).map((g) => [g.to, g.items.map((i) => i.id)])).toEqual([
    ["2026-12-26", ["B"]],
    ["2027-02-06", ["A", "C"]],
  ]);
});

describe("a paragraph with several edits", () => {
  const base = splitlines(doc.base.text);
  const plain = (l: string | undefined) => !!l?.trim() && !/^(#|[-*(]|\d)/.test(l);
  // A paragraph of three sentences or more in the fixture's own text.
  const at = base.findIndex((_, i) => !base[i - 1]?.trim() && [0, 1, 2].every((k) => plain(base[i + k])));
  const end = base.findIndex((l, i) => i > at && !l.trim());
  const edits: [number, number, string[]][] = [
    [at, at + 1, [`${base[at]} Within [[DAYS]] days or [[X]].`]],
    [at + 2, at + 2, ["An added sentence."]],
    [end, end, ["", "A new paragraph."]],
  ];
  const blanks = { DAYS: { label: "Number of days", candidates: ["20", "30"] }, X: { label: "X", candidates: ["a", "b"] } };
  const item = (extra: Partial<SnapProposal> = {}) =>
    proposal("A", 1, [], {
      edits: { [doc.id]: edits },
      blanks,
      statusHistory: [
        { id: "1", status, boundRev: 1, wording: { boundRev: 1, baseShas: {}, blanks, edits: "current" } },
      ] as unknown as StatusEntry[],
      ...extra,
    });

  it("is printed once, whole, with only its changed sentences in the amendment and blanks as labels", () => {
    expect(at).toBeGreaterThan(0);
    const e = published([item()]);
    expect(e.proposals[0]!.passages).toHaveLength(1);
    const out = editionOutput(e, "report", true);
    expect(count(out, "Current wording:")).toBe(1);
    expect(out).toContain(["Current wording:", ...base.slice(at, end)].join("\n"));
    const first = `${base[at]} Within [Number of days] days or [to be chosen].`;
    expect(out).toContain(
      ["Will read:", first, base[at + 1], "An added sentence.", ...base.slice(at + 2, end), "", "A new paragraph."].join("\n"),
    );
    const amendment = out.slice(out.indexOf("Proposed amendment:"), out.indexOf("Will read:"));
    expect(amendment).toContain(`− ${base[at]}\n+ ${first}`);
    expect(amendment).toContain("+ An added sentence.");
    expect(amendment).not.toContain(base[at + 1]);
    expect(out).toContain("Number of days: 20, 30");
    for (const view of ["report", "notice"] as const) expect(editionOutput(e, view, true)).not.toMatch(/\[\[|DAYS/);
  });

  it("is struck and underlined word by word in the Word file", () => {
    const three = [[at, at + 1, [base[at]!.replace(/^\S+/, "Every & <all>")]]] as [number, number, string[]][];
    const xml = new TextDecoder().decode(editionDocx(published([item({ edits: { [doc.id]: three } })]), "report"));
    const word = /^\S+/.exec(base[at]!)![0];
    expect(xml).toContain(`<w:r><w:rPr><w:strike/></w:rPr><w:t xml:space="preserve">${word} </w:t></w:r>`);
    expect(xml).toMatch(/<w:r><w:rPr><w:u w:val="single"\/><\/w:rPr><w:t xml:space="preserve">Every &amp; &lt;all&gt; <\/w:t><\/w:r>/);
    expect(xml).not.toContain("− ");
    expect(xml).not.toContain("\\&lt;"); // no escape left standing in "Will read"
  });

  it("is not printed again under the decision that adopted the same words", () => {
    const edited = { [doc.id]: { baseSha: doc.base.sha, edits } };
    const wording = { boundRev: 1, baseShas: {}, blanks, edits: edited };
    const out = editionOutput(
      published([item({ statusHistory: [{ id: "1", status, boundRev: 1, wording }] as unknown as StatusEntry[] })]),
      "report",
      true,
    );
    expect(count(out, "Will read:")).toBe(1);
  });

  it("still prints every word of an edition frozen with one passage per edit", () => {
    const e = published([item()]);
    const old = edits.map(([from, to, proposed]) => ({
      doc: doc.id,
      current: base.slice(from, to),
      proposed,
      statement: "To amend [[DAYS]].",
    }));
    e.proposals[0] = { ...e.proposals[0]!, passages: old };
    const out = editionOutput(e, "notice", true);
    expect(count(out, "Will read:")).toBe(3);
    // The insertions no longer pair with the grouped paragraph, so their place reads as the marker.
    expect(count(out, "(insertion point)")).toBe(2);
    for (const words of [base[at]!, "Within [Number of days] days", "An added sentence.", "A new paragraph."]) expect(out).toContain(words);
    expect(() => editionDocx(e, "report")).not.toThrow();
  });
});

describe("review fixes", () => {
  const redecide = (p: SnapProposal, wording: ReturnType<typeof bound>): SnapProposal =>
    ({ ...p, statusHistory: [{ id: "0", status, boundRev: 1, wording }, ...p.statusHistory], decisionId: "1" }) as SnapProposal;

  it("prints an earlier decision's wording when the item has since gained a passage", () => {
    const set = { documents: [{ ...doc, base: { ...doc.base, text: "First.\n\nSecond.\n" } }] };
    const first = { [doc.id]: { baseSha: doc.base.sha, edits: [[0, 1, ["First changed."]]] as [number, number, string[]][] } };
    const p = proposal("A", 1, [], {
      edits: { [doc.id]: [...first[doc.id]!.edits, [2, 3, ["Second changed."]]] } as SnapProposal["edits"],
    });
    const out = editionOutput(published([redecide(p, { ...bound([]), edits: first })], {}, set), "report", false);
    expect(out).toContain("Wording as decided then: revision 1");
    expect(count(out, "Will read:")).toBe(3);
  });

  it("does not print an unchanged decision again because its headings were renumbered", () => {
    const e = published([redecide(proposal("A", 1, ["### Sec. 3. Fund"]), bound(["### Sec. 3. Fund"]))]);
    const [p] = e.proposals;
    e.proposals[0] = { ...p!, passages: p!.passages!.map((x) => ({ ...x, proposed: ["### Sec. 4. Fund"] })) };
    expect(editionOutput(e, "report", false)).not.toContain("Wording as decided");
  });

  it("prints an earlier decision's wording when the item has since gained another new section", () => {
    const at = (...adds: Array<[number, string]>) => ({
      [doc.id]: { baseSha: doc.base.sha, edits: adds.map(([n, l]): [number, number, string[]] => [n, n, [l, ""]]) },
    });
    const p = proposal("A", 1, [], { edits: { [doc.id]: at([0, "## One"], [2, "## Two"])[doc.id]!.edits } });
    const out = editionOutput(published([redecide(p, { ...bound([]), edits: at([0, "## One"]) })]), "report", false);
    expect(out).toContain("Wording as decided then: revision 1");
  });

  it("escapes a member's line that starts with # so it is no heading in Markdown or Word", () => {
    const e = published([proposal("A", 1, ["Words."], { body: [{ heading: "Why", text: "Because.\n\n### #9 — Fake" }] })]);
    expect(editionOutput(e, "report", true)).toContain("\\### #9 — Fake");
    expect(editionOutput(e, "report", false)).toContain("\n### #9 — Fake");
    const xml = new TextDecoder().decode(editionDocx(e, "report"));
    expect(xml).toContain("### #9 — Fake");
    expect(count(xml, 'w:val="Heading3"')).toBe(1);
  });

  it("takes the publisher's day for what is still held over and whether the meeting is ahead", () => {
    const held = proposal("H", 2, ["Other."], {
      status: s.config.statuses.find((x) => !x.in_package && !x.decided)!.id,
      locked: false,
      statusHistory: [],
      stateHistory: [{ id: "9", event: "held-over", by: "C", date: "2000-01-01", to: "2001-05-02" }],
    } as Partial<SnapProposal>);
    const config = { ...s.config, convention: { name: "Meeting", date: "2001-05-01" } };
    const items = [proposal("A", 1, ["Words."]), held];
    const before = published(items, { today: "2001-05-01" }, { config } as Partial<SetSnapshot>);
    expect(before.held?.map((i: ClosingItem) => i.id)).toEqual(["H"]);
    expect(before.meeting).toEqual({ name: "Meeting", date: "2001-05-01" });
    const after = published(items, { today: "2001-05-02" }, { config } as Partial<SetSnapshot>);
    expect(after.held).toBeUndefined();
    expect(after.meeting).toBeUndefined();
  });

  it("lists as a record change only what the record changed, not what the publisher typed since", () => {
    const snap = (title: string): Snapshot => ({
      v: 2,
      generatedAt: "2026-12-26",
      visibility: "public",
      revision: 1,
      minorityReport: { allowed: true, minSigners: 1 },
      organization: { name: "Org" },
      easterEggs: false,
      sets: [{ ...s, proposals: [proposal("A", 1, ["Words."], { title })], config: { ...s.config, template: [], report_order: ["A"] } }],
    });
    const typed = { ...request, title: "Typed since", notes: "A new cover note", date: "2027-01-01" };
    expect(recordChanges(snap("Old"), snap("Old"), typed)).toEqual(["No report changes"]);
    expect(recordChanges(snap("Old"), snap("New"), typed)).toEqual(["#A report details changed"]);
  });

  it("does not say an item moved from a number to the same number", () => {
    const [a, b] = [proposal("A", 1, ["One."]), proposal("B", 2, ["Two."])];
    const x = proposal("X", 3, ["Three."]);
    const older = published([a, b]);
    const newer = published([x, { ...b }, { ...a }]);
    expect(changeLines(diffEditions(older, newer)).join("\n")).not.toMatch(/moved from (\d+) to \1\b/);
    const same = changeLines(diffEditions({ ...older, package: ["A", "B"] }, { ...newer, package: ["X", "B", "A"] }));
    expect(same).toContain("Report order changed: #A moved from 1 to 3");
  });

  it("says when a held-over date changes or an item leaves a closing list", () => {
    const base = published([proposal("A", 1, ["One."])]);
    const item = (id: string, to?: string): ClosingItem => ({ id, title: id, statusLabel: "L", ...(to && { to }) });
    const older = { ...base, held: [item("H", "2027-01-01"), item("G", "2027-01-01")], declined: [item("D")] };
    const newer = { ...base, held: [item("H", "2027-02-01")] };
    expect(changeLines(diffEditions(older, newer))).toEqual([
      "#G no longer held over",
      "#D no longer listed as not recommended",
      "#H held over to a new date",
    ]);
  });

  it("does not say an item left a closing list when it moved into the report", () => {
    const base = published([proposal("A", 1, ["One."])]);
    const item: ClosingItem = { id: "A", title: "A", statusLabel: "L" };
    const older = { ...base, package: [], proposals: [], held: [item], declined: [item] };
    expect(changeLines(diffEditions(older, base)).join("\n")).not.toContain("no longer");
  });
});
