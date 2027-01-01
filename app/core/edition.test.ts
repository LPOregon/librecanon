import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  editionYear,
  editionYearLabel,
  freezeEdition,
  nextEditionSlug,
  previousYears,
  recordChanges,
  yearEditions,
  type ClosingItem,
  type EditionExtras,
  type PublishEditionInput,
} from "./edition";
import { editionDocx, editionOutput, editionPlaces } from "./editionOutput";
import { redactEdition } from "./redact";
import { splitlines } from "./merge/merge";
import { changeLines, diffEditions, heldByDate } from "./report";
import type { EditionDoc, FrozenProposal, SetSnapshot, SnapProposal, Snapshot, StatusEntry } from "./snapshot";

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

  it("prints a reconsidered decision's record line only, without its earlier wording", () => {
    const p = proposal("A", 1, ["Settled words."]);
    const first: StatusEntry = { id: "0", status, date: "2026-11-18", boundRev: 1, wording: bound(["Older words."]) };
    const reopen: StatusEntry = { id: "r", status: "discussing", reconsiders: "0" };
    const history = [first, reopen, ...p.statusHistory];
    const out = editionOutput(published([{ ...p, statusHistory: history, decisionId: "1" } as SnapProposal]), "report", false);
    expect(out).toContain("Reconsidered decision · Recommended");
    expect(out).not.toContain("Wording as decided");
    expect(out).not.toContain("Older words.");
  });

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
    for (const out of [md, plain, word]) expect(out).toContain("New words. (#A)");
    expect(plain.split("\n").indexOf("New words. (#A)") - plain.split("\n").indexOf("Article I")).toBe(2);
  });

  it("says what the signers of a report with no wording ask for", () => {
    const report = proposal("M", 2, [], {
      edits: {},
      minorityReport: { for: "A", declaredAt: "2026-12-01", signers: [{ name: "Ann" }] },
    } as unknown as Partial<SnapProposal>);
    const out = editionOutput(published([proposal("A", 1, ["Kept."]), report]), "report", false);
    expect(count(out, "The signers ask that the text stay as it is.")).toBe(1);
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

  it("does not list as held over a minority report short of its signers", () => {
    const report = proposal("R", 2, ["Other."], {
      status: "draft",
      statusHistory: [],
      locked: false,
      minorityReport: { for: "A", declaredAt: "2026-12-01", signers: [{ name: "Ann" }] },
      stateHistory: [{ id: "2", event: "held-over", by: "Chair", date: "2026-12-01", to: "2099-01-01" }],
    } as unknown as Partial<SnapProposal>);
    const config = { ...s.config, minority_report: { min_signers: 2 }, template: [], report_order: ["A", "R"] };
    const held = (r: SnapProposal) => published([proposal("A", 1, ["Kept."]), r], {}, { config }).held?.map((i) => i.id);
    expect(held({ ...report, minorityReport: undefined })).toEqual(["R"]);
    expect(held(report)).toBeUndefined();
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
        "#C — Item C: not recommended",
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
    const amendment = out.slice(out.indexOf("Proposed amendment:"));
    expect(amendment).toContain(`− ${base[at]}\n+ ${first}`);
    expect(amendment).toContain("+ An added sentence.");
    expect(amendment).not.toContain(base[at + 1]);
    expect(out.indexOf("Current wording:")).toBeLessThan(out.indexOf("Will read:"));
    expect(out.indexOf("Will read:")).toBeLessThan(out.indexOf("Proposed amendment:"));
    expect(out).toContain("Number of days: 20, 30");
    for (const view of ["report", "notice"] as const) expect(editionOutput(e, view, true)).not.toMatch(/\[\[|DAYS/);
  });

  it("leaves no space before the full stop when a sentence's last words are struck", () => {
    const shorter = base[at]!.replace(/(\s+\S+){2}\.$/, ".");
    expect(shorter).not.toBe(base[at]);
    const out = editionOutput(published([item({ edits: { [doc.id]: [[at, at + 1, [shorter]]] } })]), "report", false);
    const amendment = out.slice(out.indexOf("Proposed amendment:"));
    expect(amendment).toContain(`− ${base[at]}\n+ ${shorter}`);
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
    expect(count(out, "New: nothing is replaced.")).toBe(2);
    for (const words of [base[at]!, "Within [Number of days] days", "An added sentence.", "A new paragraph."]) expect(out).toContain(words);
    expect(() => editionDocx(e, "report")).not.toThrow();
  });
});

describe("a decision restated on a newer adopted text (SPEC §5, §18)", () => {
  // Decided on revision 1, on a text whose first two sentences have changed since; only the second is the proposal's.
  const OLD = "Old first.\nSecond.\n";
  const set = { documents: [{ ...doc, base: { ...doc.base, text: "New first.\nSecond.\n" } }], baseTexts: { old: OLD } };
  const decided = (revision: number, was = "Second changed.") =>
    proposal("A", 1, [], {
      revision,
      edits: { [doc.id]: [[1, 2, ["Second changed."]]] } as SnapProposal["edits"],
      statusHistory: [
        {
          id: "1",
          status,
          boundRev: 1,
          wording: { boundRev: 1, baseShas: {}, blanks: {}, edits: { [doc.id]: { baseSha: "old", edits: [[1, 2, [was]]] } } },
        },
      ],
    });

  it.each([2, 3])("prints the change once, with one sentence under the decision, at revision %i", (revision) => {
    const out = editionOutput(published([decided(revision)], {}, set), "report", false);
    expect(count(out, "Will read:")).toBe(1);
    expect(count(out, "Decided on revision 1; restated on the adopted text since.")).toBe(1);
    expect(out).not.toContain("Wording as decided then");
  });

  it("says nothing of a restating for a decision taken on the revision the report prints", () => {
    expect(editionOutput(published([decided(1)], {}, set), "report", false)).not.toContain("restated on");
  });

  it("refuses to publish one restated and then behind again", () => {
    const again = { ...decided(2), restatedAt: "2026-12-01", behind: { onto: "adopted", result: "rebased" } } as SnapProposal;
    expect(() => published([again], {}, set)).toThrow('"behind"');
  });

  it("prints an amendment's decided wording in full, never as restated: its frozen edits hold its parent's changes too", () => {
    const parent = proposal("P", 2, [], { edits: { [doc.id]: [[0, 1, ["First changed."]]] } as SnapProposal["edits"] });
    const both = {
      [doc.id]: [
        [0, 1, ["First changed."]],
        [1, 2, ["Second changed."]],
      ],
    } as SnapProposal["edits"];
    const child = { ...decided(2), id: "P.a1", number: 3, parentId: "P", edits: both } as SnapProposal;
    const out = editionOutput(published([parent, child], {}, set), "report", false);
    expect(out).not.toContain("restated on");
    expect(out).toContain("Wording as decided then: revision 1");
  });

  it("publishes without a recommendation that is already in the adopted text", () => {
    const done = { ...proposal("B", 2, []), behind: { onto: "adopted", result: "empty" } } as SnapProposal;
    expect(published([decided(2), done], {}, set).proposals.map((p) => p.id)).toEqual(["A"]);
  });

  it("still prints what was decided when that is not the change the report prints", () => {
    const out = editionOutput(published([decided(2, "Second decided otherwise.")], {}, set), "report", false);
    expect(out).toContain("Wording as decided then: revision 1");
    expect(out).toContain("Second decided otherwise.");
    expect(out).not.toContain("restated on");
  });
});

describe("an item of an edition", () => {
  const text = "# Rules\n\n## 1. Shed\n\nOne.\nTwo.\n\nThree.\n";
  const set = { documents: [{ ...doc, base: { ...doc.base, text } }] };
  const edits = (list: Array<[number, number, string[]]>) => ({ edits: { [doc.id]: list } }) as Partial<SnapProposal>;

  it("prints the whole paragraph an added sentence joins, as it stands and as it will read", () => {
    const e = published([proposal("A", 1, [], edits([[6, 6, ["Added."]]]))], {}, set);
    for (const markdown of [true, false]) {
      const out = editionOutput(e, "report", markdown);
      expect(out).toContain("Current wording:\nOne.\nTwo.\n");
      expect(out).toContain("Will read:\nOne.\nTwo.\nAdded.\n");
      expect(out).toContain("Proposed amendment:\n+ Added.\n");
      expect(out).not.toContain("Unchanged context");
    }
    const alone = editionOutput(published([proposal("A", 1, [], edits([[7, 7, ["New one.", ""]]]))], {}, set), "report", false);
    expect(alone).toContain("Unchanged context:\nOne.\nTwo.\n");
    expect(alone).toContain("Will read:\nNew one.\n");
  });

  it("marks a paragraph break a change adds, and says what the sign means only then", () => {
    const out = editionOutput(published([proposal("A", 1, [], edits([[5, 5, [""]]]))], {}, set), "report", false);
    expect(out).toContain("Proposed amendment:\n− One.\n− Two.\n+ One. ¶\n+ Two.\n");
    expect(out).toContain("“¶” marks a paragraph break added or taken out.");
    const plain = published([proposal("A", 1, [], edits([[6, 6, ["Added."]]]))], {}, set);
    expect(editionOutput(plain, "report", false)).not.toContain("¶");
    expect(editionOutput(plain, "report", false)).toContain("“−” marks the old sentence and “+” the new one.");
    const xml = new TextDecoder().decode(editionDocx(plain, "report"));
    expect(xml).toContain("Strikethrough marks deletions. Underlining marks insertions.");
  });

  it("names the other items that change its section, and marks a reserve item in the Word contents", () => {
    const placed = {
      placementHistory: [{ id: "9", decision: "1", question: "Can wait?", placement: "reserve", carried: true, boundRev: 1, by: "Chair" }],
    } as unknown as Partial<SnapProposal>;
    const [a, b] = [proposal("A", 1, [], edits([[4, 5, ["Uno."]]])), proposal("B", 2, [], { ...edits([[7, 8, ["Tres."]]]), ...placed })];
    const e = published([a, b], {}, set);
    expect(e.proposals[0]!.locations).toEqual(e.proposals[1]!.locations);
    const out = editionOutput(e, "report", false);
    expect(out).toContain("\nAlso changes this article: #B.\n");
    expect(out).toContain("\nAlso changes this article: #A.\n");
    const xml = new TextDecoder().decode(editionDocx(e, "report"));
    expect(count(xml, "#B — Item B (if time permits)")).toBe(2); // the contents and the heading
    expect(xml).not.toContain(">If time permits<");
    expect(out).toContain("\nIf time permits\n");
  });

  it("puts a proposal's mark on the words it writes, in each paragraph, and never on the blank line above them", () => {
    const e = published(
      [
        proposal("A", 1, [], edits([[6, 6, ["", "Batteries:", "• first", "• second"]]])),
        proposal("B", 2, [], edits([[8, 8, ["", "### 1.2 New", "Words."]]])),
        proposal("C", 3, [], edits([[5, 6, []]])),
      ],
      { composite: { included: true } },
      set,
    );
    const lines = e.compositeTexts![doc.id]!.split("\n");
    const marked = e.compositeBadges![doc.id]!.map(({ line, ids }) => [lines[line], ...ids]);
    expect(marked).toEqual(
      expect.arrayContaining([
        ["Batteries:", "A"],
        ["• first", "A"],
        ["• second", "A"],
        ["Words.", "B"],
      ]),
    );
    expect(marked.find(([, ...ids]) => ids.includes("C"))?.[0]).toBe("One.");
    expect(marked.every(([line]) => line!.trim())).toBe(true);
  });

  it("gives the count and the reason of what it closes with, on one line each", () => {
    const e = published([
      proposal("A", 1, ["Kept."]),
      proposal("D", 2, ["No."], {
        status: "not-recommended",
        statusHistory: [
          { id: "1", status: "not-recommended", date: "2026-12-01", withoutObjection: true, note: "#A covers\nguests." } as StatusEntry,
        ],
      }),
      proposal("H", 3, ["Later."], {
        status: "draft",
        statusHistory: [],
        locked: false,
        stateHistory: [{ id: "2", event: "held-over", by: "Chair", date: "2026-12-01", to: "2099-01-01", note: "Clashes with #A." }],
      } as unknown as Partial<SnapProposal>),
    ]);
    const out = editionOutput(e, "report", false);
    expect(out).toMatch(/- #D — Item D · [^·\n]+ · 1 Dec 2026 · without objection · Reason: #A covers guests\.\n/);
    expect(out).toContain("- #H — Item H · until 1 Jan 2099 · Reason: Clashes with #A.\n");
  });

  it("keeps the label of every status its histories name", () => {
    const p = proposal("A", 1, ["Kept."]);
    const refused: StatusEntry = { id: "0", status: "not-recommended", date: "2026-11-01", boundRev: 1, wording: bound(["Other."]) };
    const reopen: StatusEntry = { id: "r", status: "discussing", reconsiders: "0" };
    const e = published([{ ...p, statusHistory: [refused, reopen, ...p.statusHistory] } as SnapProposal]);
    const label = s.config.statuses.find((x) => x.id === "not-recommended")!.label;
    expect(editionOutput(e, "report", false)).toContain(`Reconsidered decision · ${label} · 1 Nov 2026`);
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

  it("prints a heading line of the wording as its words in plain text, and with its marks in Markdown", () => {
    const e = published([redecide(proposal("A", 1, ["### Sec. 3. Fund"]), bound(["### Sec. 3. Fund"]))]);
    const plain = editionOutput(e, "report", false);
    expect(plain).toContain("Will read:\nSec. 3. Fund\n");
    expect(plain).not.toMatch(/^#/m);
    expect(editionOutput(e, "report", true)).toContain("\n### Sec. 3. Fund\n");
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
    const e = published([
      proposal("A", 1, ["Words."], { body: [{ heading: "Why", text: "Because.\n\n### #9 — Fake\n\n#7 says the same." }] }),
    ]);
    expect(editionOutput(e, "report", true)).toContain("\\### #9 — Fake");
    // A line that starts with an id is no heading, and stays as typed.
    expect(editionOutput(e, "report", true)).toContain("\n#7 says the same.");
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
    expect(recordChanges(snap("Old"), snap("New"), typed)).toEqual(["#A — New: report details changed"]);
  });

  it("lists a Depends on line that changed, not where the proposals it names have since got to", () => {
    const named = (standing: "undecided" | "recommended", line: string) => {
      const b = standing === "recommended" ? {} : ({ status: "draft", locked: false, statusHistory: [] } as Partial<SnapProposal>);
      return published([proposal("A", 1, ["X"], { condition: line }), proposal("B", 2, ["X"], b)]);
    };
    const before = named("undecided", "needs #B (the fee)");
    const after = named("recommended", "needs #B (the fee)");
    expect([before, after].map((e) => e.proposals[0]!.condition)).toEqual([
      "needs #B (still to decide) (the fee)",
      "needs #B (recommended) (the fee)",
    ]);
    expect(diffEditions(before, after).changed.map((c) => c.id)).not.toContain("A");
    // What the author typed, a bracket after the number included, is the item's own.
    const reworded = diffEditions(before, named("recommended", "needs #B (the cap)"));
    expect(reworded.changed).toContainEqual({ id: "A", reasons: ["Depends on line changed"] });
    expect(changeLines(reworded)).toContain("#A — Item A: Depends on line changed");
    // A bracket after a number that names no proposal is nobody's standing: it is typed text like any other.
    const unknown = diffEditions(named("undecided", "#99 (old draft)"), named("undecided", "#99 (new draft)"));
    expect(unknown.changed).toContainEqual({ id: "A", reasons: ["Depends on line changed"] });
    // Kept beside the printed line only where they differ, and through redaction: the changelog of a redacted site compares it too.
    expect(named("undecided", "#99 (old draft)").proposals[0]).not.toHaveProperty("conditionTyped");
    expect(redactEdition(before).proposals[0]).toMatchObject({
      condition: "needs #B (still to decide) (the fee)",
      conditionTyped: "needs #B (the fee)",
    });
  });

  it("tells the publisher when a named proposal's standing has moved the line they read", () => {
    const snap = (state: "open" | "withdrawn"): Snapshot => ({
      v: 2,
      generatedAt: "2026-12-26",
      visibility: "public",
      revision: 1,
      minorityReport: { allowed: true, minSigners: 1 },
      organization: { name: "Org" },
      easterEggs: false,
      sets: [
        {
          ...s,
          proposals: [
            proposal("A", 1, ["Words."], { condition: "needs #B" }),
            proposal("B", 2, ["Other."], { state, status: "draft", locked: false, statusHistory: [] }),
          ],
          config: { ...s.config, template: [], report_order: ["A"] },
        },
      ],
    });
    expect(recordChanges(snap("open"), snap("withdrawn"), request)).toContain(
      "#A — Item A: its Depends on line now reads “needs #B (withdrawn)”",
    );
    expect(recordChanges(snap("open"), snap("open"), request)).toEqual(["No report changes"]);
    const tied = (state: "open" | "withdrawn"): Snapshot => {
      const out = snap(state);
      out.sets[0]!.proposals[0]!.goesWith = ["B"];
      return out;
    };
    expect(recordChanges(tied("open"), tied("withdrawn"), request)).toContain("#A — Item A: it now reads “Goes with #B (withdrawn)”");
  });

  it("reads the reviewed record on the day it was reviewed, so a hold that ends in between is named", () => {
    const held = proposal("H", 2, ["Later."], {
      status: "draft",
      statusHistory: [],
      locked: false,
      stateHistory: [{ id: "2", event: "held-over", by: "Chair", date: "2026-12-01", to: "2026-12-27" }],
    } as unknown as Partial<SnapProposal>);
    const snap: Snapshot = {
      v: 2,
      generatedAt: "2026-12-26",
      visibility: "public",
      revision: 1,
      minorityReport: { allowed: true, minSigners: 1 },
      organization: { name: "Org" },
      easterEggs: false,
      sets: [{ ...s, proposals: [proposal("A", 1, ["Kept."]), held], config: { ...s.config, template: [], report_order: ["A"] } }],
    };
    const later = { ...request, today: "2026-12-28" };
    expect(recordChanges(snap, snap, later, "2026-12-26")).toContain("#H — Item H: no longer held over");
    expect(recordChanges(snap, snap, later)).toEqual(["No report changes"]);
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
      "#G — G: no longer held over",
      "#D — D: no longer listed as not recommended",
      "#H — H: held over to a new date",
    ]);
  });

  it("does not say an item left a closing list when it moved into the report", () => {
    const base = published([proposal("A", 1, ["One."])]);
    const item: ClosingItem = { id: "A", title: "A", statusLabel: "L" };
    const older = { ...base, package: [], proposals: [], held: [item], declined: [item] };
    expect(changeLines(diffEditions(older, base)).join("\n")).not.toContain("no longer");
  });
});

it("stores no blank values for a proposal that has none left", () => {
  const e = published([proposal("A", 1, ["One."])], { composite: { included: true, blanks: { A: {} } } });
  expect(e.composite).toEqual({ included: true, ids: ["A"] });
});

describe("an edition belongs to its year (SPEC §18)", () => {
  const edition = (slug: string): SetSnapshot["editions"][number] => ({
    slug,
    name: slug,
    designation: slug.endsWith("final") ? "final" : slug.includes("supplement-") ? "supplement" : "draft",
    date: "2027-03-01T00:00:00.000Z",
    publishedBy: "Chair",
  });
  const inYear = (cycle: string, ...slugs: string[]): SetSnapshot => ({
    ...s,
    config: { ...s.config, cycle },
    editions: slugs.map(edition),
  });

  it("starts each year's names again, whatever last year published", () => {
    const set = inYear("2028", "2027-draft-1", "2027-final");
    expect(nextEditionSlug(set, "draft")).toBe("2028-draft-1");
    expect(nextEditionSlug(set, "final")).toBe("2028-final");
    expect(nextEditionSlug(set, "supplement")).toBeUndefined();
  });

  it("numbers on within the year", () => {
    expect(nextEditionSlug(inYear("2028", "2027-draft-7", "2028-draft-1", "2028-draft-2"), "draft")).toBe("2028-draft-3");
    const closed = inYear("2028", "2028-draft-1", "2028-final", "2028-supplement-1");
    expect(nextEditionSlug(closed, "supplement")).toBe("2028-supplement-2");
    expect(nextEditionSlug(closed, "draft")).toBeUndefined();
    expect(nextEditionSlug(closed, "final")).toBeUndefined();
  });

  it("does not mix years whose names begin alike", () => {
    const slugs = ["2027-final", "2027-b-draft-1"];
    expect(yearEditions(inYear("2027", ...slugs)).map((e) => e.slug)).toEqual(["2027-final"]);
    expect(yearEditions(inYear("2027 B", ...slugs)).map((e) => e.slug)).toEqual(["2027-b-draft-1"]);
    expect(nextEditionSlug(inYear("2027 B", ...slugs), "draft")).toBe("2027-b-draft-2");
  });

  it("reads the year of a slug, also of a year named like an edition", () => {
    expect(["2027-draft-12", "2027-final", "2026-27-supplement-1"].map(editionYear)).toEqual(["2027", "2027", "2026-27"]);
    expect(["final-final", "final-draft-1", "draft-1-final", "draft-1-draft-1"].map(editionYear)).toEqual([
      "final",
      "final",
      "draft-1",
      "draft-1",
    ]);
  });

  it("puts an edition named before years were in the address in no current year", () => {
    expect(["draft-1", "final", "supplement-2"].map(editionYear)).toEqual(["", "", ""]);
    const set = inYear("2027", "draft-1", "final");
    expect(yearEditions(set)).toEqual([]);
    expect(nextEditionSlug(set, "draft")).toBe("2027-draft-1");
  });

  it("lists the other years newest first, each newest first, and never the current one", () => {
    const at = (slug: string, date: string) => ({ ...edition(slug), date });
    const set = {
      ...inYear("2028"),
      editions: [
        at("draft-1", "2024-01-01T00:00:00.000Z"),
        at("2026-final", "2026-03-01T00:00:00.000Z"),
        at("2027-draft-1", "2027-01-01T00:00:00.000Z"),
        at("2028-draft-1", "2028-01-01T00:00:00.000Z"),
        at("2027-final", "2027-03-01T00:00:00.000Z"),
      ],
    };
    expect(previousYears(set).map(({ year, label, editions }) => [year, label, editions.map((e) => e.slug)])).toEqual([
      ["2027", "2027", ["2027-final", "2027-draft-1"]],
      ["2026", "2026", ["2026-final"]],
      ["", "", ["draft-1"]],
    ]);
    expect(previousYears(inYear("2028", "2028-final"))).toEqual([]);
  });

  it("names a year as its proposals do, else by its address", () => {
    const set = { ...inYear("2028"), proposals: [{ ...s.proposals[0]!, cycle: "2026/27" }] };
    expect(["2026-27", "2025", ""].map((year) => editionYearLabel(set, year))).toEqual(["2026/27", "2025", ""]);
  });
});

describe("where each block of an item stands (SPEC §18)", () => {
  const text = "# Rules\n\n## Article I\n\n### 1. Shed\n\nOne.\n\n### 2. Gate\n\nTwo.\n";
  const set = { documents: [{ ...doc, base: { ...doc.base, text } }] };
  const item = (id: string, number: number, edits: Array<[number, number, string[]]>) =>
    proposal(id, number, [], { edits: { [doc.id]: edits } } as Partial<SnapProposal>);
  const of = (e: EditionDoc, id: string) => editionOutput(e, "report", false).split(`#${id} — Item ${id}\n`)[1]!.split(". #")[0]!;

  it("heads each block with its place, and says under the block what else changes its section", () => {
    const e = published(
      [
        item("A", 1, [
          [6, 7, ["Uno."]],
          [10, 11, ["Dos."]],
        ]),
        item("B", 2, [[10, 11, ["Deux."]]]),
      ],
      {},
      set,
    );
    const out = of(e, "A");
    const title = e.documents[0]!.title;
    expect(out).toContain(`\n${title} · Art. I §1\n\nCurrent wording:\nOne.`);
    expect(out).toContain(`\n${title} · Art. I §2\n\nAlso changes this section: #B.\n\nCurrent wording:\nTwo.`);
    // Once, at its block: not under the item's title too.
    expect(out.split("Also changes this section")).toHaveLength(2);
  });

  it("says so under a new section too, when another item changes the section quoted before it", () => {
    const added = item("A", 1, [[11, 11, ["", "### 3. Path", "", "Three."]]]);
    const e = published([added, item("B", 2, [[10, 11, ["Deux."]]])], {}, set);
    const out = of(e, "A");
    expect(out).toContain("Also changes this section: #B.\n\nCurrent wording before it:\nTwo.");
    expect(out).not.toContain("Unchanged context");
    // The item's own line names the place, since "this section" would not say the quoted one.
    expect(e.proposals[0]!.also).toBe("Also changed by: #B at Art. I §2.");
    const alone = editionOutput(published([added], {}, set), "report", false);
    expect(alone).toContain("Unchanged context:\nTwo.");
    expect(alone).not.toContain("Also changes");
  });

  it("cites an item's places under its title as the screens do, a later document named once", () => {
    const two = [
      { ...doc, id: "a", title: "Court Bylaws", base: { ...doc.base, text } },
      { ...doc, id: "b", title: "Court Policies", base: { ...doc.base, sha: "policies", text } },
    ];
    const edits = {
      a: [],
      b: [
        [6, 7, ["Uno."]],
        [10, 11, ["Dos."]],
      ],
    };
    const e = {
      documents: two.map((d) => ({ id: d.id, title: d.title, sha: d.base.sha })),
      baseTexts: Object.fromEntries(two.map((d) => [d.base.sha, text])),
    } as unknown as EditionDoc;
    const item = { edits: { a: [[6, 7, ["Un."]]], b: edits.b } } as unknown as FrozenProposal;
    expect(editionPlaces(e, item)).toBe("Art. I §1; Policies Art. I §1; Art. I §2");
  });

  it("freezes where each proposal a Depends on line names stood, and says which two conflict", () => {
    const both = [proposal("A", 1, ["X"], { condition: "needs #B" }), proposal("B", 2, ["Y"])];
    const e = published(both);
    expect(e.proposals[0]!.condition).toBe("needs #B (recommended)");
    expect(editionOutput(e, "report", false)).toContain("Depends on: needs #B (recommended)\n");
    expect(e.interactions!.join("\n")).toMatch(/^#A conflicts with #B(: |$)/);
  });

  it("calls the line about another proposal by the screen's words, and leaves an unnamed organization out of the Word header", () => {
    const e = published([proposal("A", 1, ["X"], { condition: "needs #B" })]);
    expect(editionOutput(e, "notice", false)).toContain("Depends on: needs #B");
    expect(editionOutput(e, "report", false)).not.toContain("Condition:");
    const word = new TextDecoder().decode(editionDocx({ ...e, organization: "" }, "report"));
    expect(word).not.toContain(` · ${e.name}<`);
    expect(word).toContain(`>${e.name}<`);
  });
});

it("keeps what was decided together with others out of an edition", () => {
  const entry = { id: "1", status: "recommended", boundRev: 1, wording: { boundRev: 1, baseShas: {}, blanks: {}, edits: "current" } };
  const frozen = published([
    proposal("A", 1, ["Yes."], { statusHistory: [{ ...entry, together: { group: "1", with: ["B"] } }] } as never),
    proposal("B", 2, ["Yes."], { statusHistory: [{ ...entry, id: "2", together: { group: "1", with: ["A"] } }] } as never),
  ]);
  expect(JSON.stringify(frozen)).not.toContain("together");
});

describe("Goes with in an edition (SPEC §5)", () => {
  const out = { status: "draft", locked: false, statusHistory: [] } as Partial<SnapProposal>;
  const items = (a: string[], c: Partial<SnapProposal> = {}) => [
    proposal("A", 1, ["X"], { goesWith: a }),
    proposal("B", 2, ["X"], { goesWith: ["A", "C"] }),
    proposal("C", 3, ["X"], { ...out, ...c }),
  ];

  it("says where one it leaves out stood, and compares who they are, not where they have got to", () => {
    const before = published(items(["B", "C"]));
    expect(before.proposals[0]!.goesWith).toEqual([{ id: "B" }, { id: "C", standing: "still to decide" }]);
    expect(editionOutput(before, "report", false)).toContain("Goes with #B and #C (still to decide)\n");
    expect(redactEdition(before).proposals[0]!.goesWith).toEqual(before.proposals[0]!.goesWith);
    const moved = published(items(["B", "C"], { state: "withdrawn" }));
    expect(moved.proposals[0]!.goesWith![1]).toEqual({ id: "C", standing: "withdrawn" });
    expect(diffEditions(before, moved).changed.map((c) => c.id)).not.toContain("A");
    const fewer = diffEditions(before, published(items(["B"])));
    expect(fewer.changed).toContainEqual({ id: "A", reasons: ["Goes with changed"] });
    expect(changeLines(fewer)).toContain("#A — Item A: Goes with changed");
  });
});
