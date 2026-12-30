import { describe, expect, it } from "vitest";
import {
  editionComposite,
  editionCutLines,
  editionDecisionLines,
  editionDecisions,
  editionDocx,
  editionOutput,
  editionPlacementLabelOf,
  editionPlacementLines,
  idParts,
} from "./editionOutput";
import type { Correction, EditionDoc, FrozenProposal, PlacementEntry, StatusEntry } from "./snapshot";

const roll = (votes: string) => votes.split(" ").map((v, i) => ({ member: `M${i + 1}`, vote: v as "yes" | "no" }));
const fix = (id: string, tally: Correction["tally"], extra: Partial<Correction> = {}): Correction => ({
  id,
  tally,
  reason: `Reason ${id}`,
  source: `Minutes ${id}`,
  by: "Chair",
  date: "2026-03-05",
  recordedAt: "2026-03-05T10:00:00Z",
  ...extra,
});
const decided = (extra: Partial<StatusEntry> = {}): StatusEntry => ({
  id: "1",
  status: "recommended",
  date: "2026-03-01",
  by: "Chair",
  tally: { yes: 7, no: 2, abstain: 0 },
  ...extra,
});
const owner = (statusHistory: StatusEntry[], decisionId: string, placementHistory: PlacementEntry[] = []) =>
  ({ statusHistory, decisionId, status: "recommended", statusLabel: "Recommended", placementHistory }) as Pick<
    FrozenProposal,
    "statusHistory" | "decisionId" | "status" | "statusLabel" | "placementHistory"
  >;
const vote = (id: string, decision: string, extra: Partial<PlacementEntry> = {}): PlacementEntry => ({
  id,
  decision,
  question: "Move it?",
  placement: "cut",
  carried: true,
  boundRev: 1,
  by: "Chair",
  tally: { yes: 3, no: 2, abstain: 0 },
  ...extra,
});

describe("an edition's vote history (SPEC §5, §18)", () => {
  it("prints a vote never corrected as before", () => {
    const e = decided({ roll: roll("yes no") });
    expect(editionDecisionLines(owner([e], "1"), e)).toEqual([
      "Standing decision · Recommended · 7 yes, 2 no, 0 abstain · 1 Mar 2026 · recorded by Chair",
      "Roll call: M1: yes, M2: no",
    ]);
  });

  it("leads with the count and roll that stand, keeps the ones first recorded, and says what each correction changed", () => {
    const e = decided({
      tally: { yes: 2, no: 1, abstain: 0 },
      roll: roll("yes yes no"),
      corrections: [
        fix("2", { yes: 1, no: 2, abstain: 0 }, { roll: roll("yes no no") }),
        fix(
          "3",
          { yes: 1, no: 1, abstain: 0 },
          {
            roll: [
              { member: "M1", vote: "yes" },
              { member: "M3", vote: "no" },
            ],
          },
        ),
      ],
    });
    expect(editionDecisionLines(owner([e], "1"), e)).toEqual([
      "Standing decision · Recommended · 1 yes, 1 no, 0 abstain · count corrected, first recorded 2 yes, 1 no, 0 abstain · 1 Mar 2026 · recorded by Chair",
      "Roll call as corrected: M1: yes, M3: no",
      "Roll call as first recorded: M1: yes, M2: yes, M3: no",
      "Count corrected from 2 yes, 1 no, 0 abstain to 1 yes, 2 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · recorded by Chair",
      "Roll call corrected: M2: yes → no",
      "Count corrected from 1 yes, 2 no, 0 abstain to 1 yes, 1 no, 0 abstain · Reason 3 · source Minutes 3 · 5 Mar 2026 · recorded by Chair · this count stands",
      "Roll call corrected: M2: no → not listed",
    ]);
  });

  it("prints counts only when the edition is redacted (no rolls), keeping as amended after the counts", () => {
    const e = decided({
      asAmended: true,
      by: "Committee member",
      corrections: [fix("2", { yes: 6, no: 3, abstain: 0 }, { by: "Committee member" })],
    });
    expect(editionDecisionLines(owner([e], "1"), e)).toEqual([
      "Standing decision · Recommended · 6 yes, 3 no, 0 abstain · count corrected, first recorded 7 yes, 2 no, 0 abstain · as amended · 1 Mar 2026",
      "Count corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · this count stands",
    ]);
  });

  it("says which placement vote applies to the recommendation that stands", () => {
    const old = decided();
    const reopen: StatusEntry = { id: "3", status: "discussing", by: "Chair", reconsiders: "1" };
    const standing = decided({ id: "4", date: "2026-04-01", tally: { yes: 8, no: 1, abstain: 0 } });
    const votes = [
      vote("2", "1"),
      vote("5", "4", { placement: "reserve" }),
      vote("6", "4", { placement: "primary", carried: false }),
      vote("7", "4", { placement: "primary" }),
    ];
    const p = owner([old, reopen, standing], "4", votes);
    expect(votes.map((v) => editionPlacementLabelOf(p, v))).toEqual([
      "Placement vote on a reconsidered decision of 1 Mar 2026 (7 yes, 2 no, 0 abstain), no longer applies",
      "Placement vote, replaced by a later placement vote",
      "",
      "",
    ]);
    expect(editionPlacementLines(votes[0]!, editionPlacementLabelOf(p, votes[0]!))).toEqual([
      "Placement vote on a reconsidered decision of 1 Mar 2026 (7 yes, 2 no, 0 abstain), no longer applies · Removed from the report · carried, 3 yes, 2 no, 0 abstain · recorded by Chair",
      "Motion: Move it?",
    ]);
    // The one that applies is a line of its own under the decision, starting with what it says and its own count.
    expect(editionPlacementLines({ ...votes[1]!, date: "2026-04-01" }, editionPlacementLabelOf(p, votes[3]!))).toEqual([
      "Only if there is time · carried, 3 yes, 2 no, 0 abstain · 1 Apr 2026 · recorded by Chair",
      "Motion: Move it?",
    ]);
    expect(editionPlacementLines(votes[2]!, editionPlacementLabelOf(p, votes[2]!))[0]).toMatch(
      /^In the main report · did not carry, 3 yes/,
    );
  });

  it("prints the appendix's decision and the vote that removed it with their first counts and corrections", () => {
    const decision = decided({ corrections: [fix("2", { yes: 6, no: 3, abstain: 0 })] });
    const removal = vote("3", "1", {
      roll: roll("yes yes no"),
      tally: { yes: 2, no: 1, abstain: 0 },
      corrections: [fix("4", { yes: 1, no: 2, abstain: 0 }, { roll: roll("yes no no") })],
    });
    expect(editionCutLines({ id: "7", title: "T", number: 7, statusLabel: "Recommended", decision, vote: removal })).toEqual([
      "Standing decision · Recommended · 6 yes, 3 no, 0 abstain · count corrected, first recorded 7 yes, 2 no, 0 abstain · 1 Mar 2026 · recorded by Chair",
      "Count corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · recorded by Chair · this count stands",
      "Removed from the report · carried, 1 yes, 2 no, 0 abstain · count corrected, first recorded 2 yes, 1 no, 0 abstain · recorded by Chair",
      "Motion: Move it?",
      "Roll call as corrected: M1: yes, M2: no, M3: no",
      "Roll call as first recorded: M1: yes, M2: yes, M3: no",
      "Count corrected from 2 yes, 1 no, 0 abstain to 1 yes, 2 no, 0 abstain · Reason 4 · source Minutes 4 · 5 Mar 2026 · recorded by Chair · this count stands",
      "Roll call corrected: M2: yes → no",
    ]);
  });

  it("names a roll first recorded with a correction once, says when a correction drops the roll or keeps the count", () => {
    const added = decided({
      tally: { yes: 2, no: 0, abstain: 0 },
      corrections: [fix("2", { yes: 1, no: 1, abstain: 0 }, { roll: roll("yes no") })],
    });
    expect(editionDecisionLines(owner([added], "1"), added)).toEqual([
      "Standing decision · Recommended · 1 yes, 1 no, 0 abstain · count corrected, first recorded 2 yes, 0 no, 0 abstain · 1 Mar 2026 · recorded by Chair",
      "Roll call as corrected: M1: yes, M2: no",
      "Count corrected from 2 yes, 0 no, 0 abstain to 1 yes, 1 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · recorded by Chair · this count stands",
      "Roll call first recorded with this correction (shown as corrected)",
    ]);
    const swapped = decided({
      tally: { yes: 1, no: 1, abstain: 0 },
      roll: roll("yes no"),
      corrections: [
        fix("2", { yes: 1, no: 1, abstain: 0 }, { roll: roll("no yes") }),
        fix("3", { yes: 0, no: 2, abstain: 0 }),
        fix("4", { yes: 1, no: 1, abstain: 0 }, { roll: roll("yes no") }),
      ],
    });
    expect(editionDecisionLines(owner([swapped], "1"), swapped)).toEqual([
      "Standing decision · Recommended · 1 yes, 1 no, 0 abstain · count corrected · 1 Mar 2026 · recorded by Chair",
      "Roll call as first recorded and as corrected: M1: yes, M2: no",
      "Correction kept the count at 1 yes, 1 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · recorded by Chair",
      "Roll call corrected: M1: yes → no, M2: no → yes",
      "Count corrected from 1 yes, 1 no, 0 abstain to 0 yes, 2 no, 0 abstain · Reason 3 · source Minutes 3 · 5 Mar 2026 · recorded by Chair",
      "Roll call not recorded with this correction",
      "Count corrected from 0 yes, 2 no, 0 abstain to 1 yes, 1 no, 0 abstain · Reason 4 · source Minutes 4 · 5 Mar 2026 · recorded by Chair · this count stands",
      "Roll call first recorded with this correction (shown as corrected)",
    ]);
  });

  it("takes the count from a roll recorded without a tally, corrected or not", () => {
    const e = decided({ tally: undefined, roll: roll("yes yes no"), corrections: [fix("2", { yes: 1, no: 2, abstain: 0 })] });
    expect(editionDecisionLines(owner([e], "1"), e)[0]).toBe(
      "Standing decision · Recommended · 1 yes, 2 no, 0 abstain · count corrected, first recorded 2 yes, 1 no, 0 abstain · 1 Mar 2026 · recorded by Chair",
    );
    const plain = decided({ tally: undefined, roll: roll("yes yes no") });
    expect(editionDecisionLines(owner([plain], "1"), plain)[0]).toBe(
      "Standing decision · Recommended · 2 yes, 1 no, 0 abstain · 1 Mar 2026 · recorded by Chair",
    );
  });

  it("does not say a failed vote on a replaced decision no longer applies, and lists the decision it targeted", () => {
    const old = decided({ wording: undefined });
    const standing = decided({ id: "4", date: "2026-04-01" });
    const failed = vote("2", "1", { carried: false });
    const p = { ...owner([old, standing], "4", [failed]), body: [], edits: {} } as unknown as FrozenProposal;
    expect(editionPlacementLabelOf(p, failed)).toBe("Placement vote on an earlier decision of 1 Mar 2026 (7 yes, 2 no, 0 abstain)");
    expect(editionDecisions(p).map((e) => e.id)).toEqual(["1", "4"]);
  });
});

describe("an edition's Markdown download", () => {
  const composite = {
    name: "Report <img src=x onerror=1>",
    slug: "draft-1",
    designation: "draft",
    organization: "Org",
    committee: "Cttee",
    cycle: "2026",
    date: "2026-03-01",
    documents: [{ id: "d", title: "Doc" }],
    composite: { included: true, ids: ["1"] },
    compositeTexts: { d: "Pay <script>x</script> dues." },
  } as unknown as EditionDoc;
  it("doubles backslashes before a `<`, so a typed `\\<` cannot cancel the escape", () => {
    const c = { ...composite, compositeTexts: { d: "A \\<b>x\\\\<i>" } } as unknown as EditionDoc;
    const md = editionOutput(c, "composite", true);
    expect(md).toContain("A \\\\\\<b>x");
    expect(md).toContain("\\\\\\\\\\<i>");
  });
  it("carries no raw HTML in Markdown and leaves plain text alone", () => {
    const md = editionOutput(composite, "composite", true);
    expect(md).not.toMatch(/(^|[^\\])</);
    expect(md).toContain("Pay \\<script>x\\</script> dues.");
    expect(editionOutput(composite, "composite", false)).toContain("<script>");
  });
});

describe("an edition's Word download", () => {
  const edition = {
    name: "Report & <b>",
    slug: "draft-1",
    designation: "draft",
    organization: "Org",
    committee: "Cttee",
    cycle: "2026",
    date: "2026-03-01",
    documents: [{ id: "d", title: "Doc" }],
    composite: { included: true, ids: ["1"] },
    compositeTexts: { d: "## Article I\n\nPay dues." },
  } as unknown as EditionDoc;
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  it("is a zip of Word parts carrying the edition's text, header and footer", () => {
    const bytes = editionDocx(edition, "composite");
    expect(text(bytes.slice(0, 2))).toBe("PK");
    const xml = text(bytes);
    expect(xml).toContain("Pay dues.");
    expect(xml).toContain("Org · Report &amp; ");
    expect(xml).toContain("DRAFT — not for adoption");
    expect(xml).not.toContain("<b>");
  });
});

it("prints each signer of a minority report on a line of their own", () => {
  const item = (id: string, extra: Partial<FrozenProposal>) =>
    ({
      id,
      number: Number(id),
      title: `Item ${id}`,
      depth: 0,
      status: "recommended",
      statusLabel: "Recommended",
      statusHistory: [],
      body: [],
      edits: {},
      passages: [],
      ...extra,
    }) as unknown as FrozenProposal;
  const report = item("2", {
    minorityReport: { for: "1", declaredAt: "", signers: [{ name: "Ada", note: "the last clause only" }, { name: "Bea" }] },
  } as Partial<FrozenProposal>);
  const edition = {
    ...{
      slug: "report",
      designation: "draft",
      label: "Report",
      publishedAt: "2026-03-05",
      documents: [],
      cuts: [],
      package: ["1"],
      reportOrder: [],
    },
    proposals: [item("1", {}), report],
  } as unknown as EditionDoc;
  const out = editionOutput(edition, "report", true);
  expect(out).toContain("\nAda · the last clause only\n");
  expect(out).toContain("\nBea\n");
  expect(out).toContain("\nMinority report: #2, signed by Ada and Bea\n");
  const unnamed = { ...report, minorityReport: { ...report.minorityReport!, signers: [{ name: "Committee member" }] } };
  expect(editionOutput({ ...edition, proposals: [item("1", {}), unnamed] }, "report", true)).toContain("\nMinority report: #2\n");
  expect(out).toContain("present their views on #1.\n\nThe signers ask that the text stay as it is.\n");
  const reworded = { ...report, edits: { d: [[0, 1, ["x"]]] } } as unknown as FrozenProposal;
  expect(editionOutput({ ...edition, proposals: [item("1", {}), reworded] }, "report", true)).not.toContain("stay as it is");
});

it("prints a minority report on its own decision as asking for adoption, and no pointer to itself", () => {
  const own = {
    id: "2",
    number: 2,
    title: "Item 2",
    depth: 0,
    status: "cut",
    statusLabel: "Cut",
    statusHistory: [],
    body: [],
    edits: {},
    passages: [],
    minorityReport: { for: "2", declaredAt: "", signers: [{ name: "Ada" }] },
  };
  const edition = {
    slug: "report",
    designation: "draft",
    label: "Report",
    publishedAt: "2026-03-05",
    documents: [],
    cuts: [],
    package: [],
    reportOrder: [],
    proposals: [own],
  } as unknown as EditionDoc;
  const out = editionOutput(edition, "report", true);
  expect(out.split("\nMinority report: the signers ask that this proposal be adopted.\n")).toHaveLength(2);
  expect(out).toContain("\nThe undersigned, a minority of the committee, ask that #2 be adopted.\n\nAda\n");
  expect(out).not.toContain("present their views");
  expect(out).not.toContain("Minority report: #2");
});

describe("an edition's decisions", () => {
  it("print the label of every status they name, not its stored id", () => {
    const refused = decided({ status: "declined", date: "2026-02-01" });
    const p = owner([refused, decided({ id: "2" })], "2");
    const labels = { declined: "Not recommended", recommended: "Recommended" };
    expect(editionDecisionLines(p, refused, labels)[0]).toMatch(/^Earlier decision · Not recommended · /);
  });

  it("print one reopened and recorded again just as it was once, as the one that stands", () => {
    const history = [
      decided({ wording: {} as never }),
      { id: "2", status: "discussing", reconsiders: "1" },
      decided({ id: "3", note: "Refitted." }),
    ];
    const of = (last: Partial<StatusEntry>) =>
      editionDecisions({ ...owner([...history.slice(0, 2), { ...history[2]!, ...last }] as StatusEntry[], "3") } as FrozenProposal).map(
        (e) => e.id,
      );
    expect(of({})).toEqual(["3"]);
    expect(of({ date: "2026-03-08" })).toEqual(["1", "3"]);
    // One a placement vote was taken on stays: that vote names it.
    const placed = { ...owner(history as StatusEntry[], "3"), placementHistory: [{ decision: "1" }] } as unknown as FrozenProposal;
    expect(editionDecisions(placed).map((e) => e.id)).toEqual(["1", "3"]);
  });
});

it("sets apart the ids of known proposals in a line, for a page to link", () => {
  expect(idParts("#M and #M.a1: shared; see #X, #12.", new Set(["M", "M.a1", "12"]))).toEqual([
    { id: "M" },
    { text: " and " },
    { id: "M.a1" },
    { text: ": shared; see #X, " },
    { id: "12" },
    { text: "." },
  ]);
  expect(idParts("#5-alt - see #5-alt, #5.", new Set(["5", "5-alt"]))).toEqual([
    { id: "5-alt" },
    { text: " - see " },
    { id: "5-alt" },
    { text: ", " },
    { id: "5" },
    { text: "." },
  ]);
  expect(idParts("No ids.", new Set())).toEqual([{ text: "No ids." }]);
});

it("leaves out no mark stored on a blank line: it goes to what follows, or at the end to what is above", () => {
  const e = {
    compositeTexts: { d: "# Rules\n\nOne.\n\nTwo.\n" },
    compositeBadges: {
      d: [
        { line: 3, ids: ["A"] },
        { line: 5, ids: ["B"] },
      ],
    },
  } as unknown as EditionDoc;
  expect(editionComposite(e, "d").blocks.map((b) => [b.text, b.ids])).toEqual([
    ["One.", []],
    ["Two.", ["A", "B"]],
  ]);
});

it("reads the full text as paragraphs, each with the proposals that changed it", () => {
  const text = ["---", "adopted: 2024", "---", "# Rules", "", "## 1. Shed", "One.", "Two.", "", "• first", "• second", ""];
  const e = {
    compositeTexts: { d: text.join("\n") },
    compositeBadges: {
      d: [
        { line: 3, ids: ["T"] },
        { line: 6, ids: ["A"] },
        { line: 7, ids: ["B", "A"] },
        { line: 10, ids: ["C"] },
      ],
    },
  } as unknown as EditionDoc;
  expect(editionComposite(e, "d")).toEqual({
    titleIds: ["T"],
    blocks: [
      { at: 5, level: 2, text: "1. Shed", item: false, ids: [] },
      { at: 6, level: 0, text: "One. Two.", item: false, ids: ["A", "B"] },
      { at: 9, level: 0, text: "• first", item: true, ids: [] },
      { at: 10, level: 0, text: "• second", item: true, ids: ["C"] },
    ],
  });
  const full = {
    ...e,
    name: "Report",
    slug: "2027-final",
    designation: "final",
    cycle: "2027",
    documents: [
      { id: "d", title: "Rules" },
      { id: "x", title: "Bylaws" },
    ],
    composite: { included: true, ids: ["A"] },
    compositeTexts: { d: text.join("\n"), x: "Other text." },
    proposals: [],
    package: [],
  } as unknown as EditionDoc;
  const alone = editionOutput(full, "composite", false, undefined, { doc: "d" });
  expect(alone).toContain("\nRules (#T)\n\n1. Shed\n\nOne. Two. (#A, #B)\n\n• first\n• second (#C)\n");
  expect(alone).not.toContain("Other text.");
  expect(editionOutput(full, "composite", false)).toContain("Other text.");
  expect(editionOutput(full, "composite", true)).toContain("\n### 1. Shed\n\nOne. Two. (#A, #B)\n");
});

it("starts a file made after the year closed with what the edition is, and no other", () => {
  const e = {
    name: "Final",
    slug: "2027-final",
    designation: "final",
    cycle: "2027",
    documents: [],
    proposals: [],
    package: [],
  } as unknown as EditionDoc;
  const says = "This is an edition of the committee’s 2027 report. It does not say what was adopted.";
  for (const markdown of [true, false]) {
    expect(editionOutput(e, "report", markdown, undefined, { pastYear: true }).startsWith(says)).toBe(true);
    expect(editionOutput(e, "report", markdown)).not.toContain("does not say what was adopted");
  }
  const xml = new TextDecoder().decode(editionDocx(e, "report", undefined, { pastYear: true }));
  expect(xml.indexOf(says)).toBeLessThan(xml.indexOf('w:val="Heading1"'));
  expect(xml.indexOf(says)).toBeGreaterThan(0);
});
