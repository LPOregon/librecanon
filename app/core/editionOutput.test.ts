import { describe, expect, it } from "vitest";
import {
  editionCutLines,
  editionDecisionLines,
  editionDecisions,
  editionDocx,
  editionOutput,
  editionPlacementLabelOf,
  editionPlacementLines,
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
      "Standing decision · Recommended · 7 yes, 2 no, 0 abstain · 1 Mar 2026 · Chair",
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
      "Standing decision · Recommended · 1 yes, 1 no, 0 abstain · count corrected, first recorded 2 yes, 1 no, 0 abstain · 1 Mar 2026 · Chair",
      "Roll call as corrected: M1: yes, M3: no",
      "Roll call as first recorded: M1: yes, M2: yes, M3: no",
      "Count corrected from 2 yes, 1 no, 0 abstain to 1 yes, 2 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · Chair",
      "Roll call corrected: M2: yes → no",
      "Count corrected from 1 yes, 2 no, 0 abstain to 1 yes, 1 no, 0 abstain · Reason 3 · source Minutes 3 · 5 Mar 2026 · Chair · this count stands",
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
      "Standing decision · Recommended · 6 yes, 3 no, 0 abstain · count corrected, first recorded 7 yes, 2 no, 0 abstain · as amended · 1 Mar 2026 · Committee member",
      "Count corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · Committee member · this count stands",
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
      "Placement vote",
      "Placement vote in effect",
    ]);
    expect(editionPlacementLines(votes[0]!, editionPlacementLabelOf(p, votes[0]!))).toEqual([
      "Placement vote on a reconsidered decision of 1 Mar 2026 (7 yes, 2 no, 0 abstain), no longer applies · Move it? · removed from the report · carried · 3 yes, 2 no, 0 abstain · Chair",
    ]);
  });

  it("prints the appendix's decision and the vote that removed it with their first counts and corrections", () => {
    const decision = decided({ corrections: [fix("2", { yes: 6, no: 3, abstain: 0 })] });
    const removal = vote("3", "1", {
      roll: roll("yes yes no"),
      tally: { yes: 2, no: 1, abstain: 0 },
      corrections: [fix("4", { yes: 1, no: 2, abstain: 0 }, { roll: roll("yes no no") })],
    });
    expect(editionCutLines({ id: "7", title: "T", number: 7, statusLabel: "Recommended", decision, vote: removal })).toEqual([
      "Standing decision · Recommended · 6 yes, 3 no, 0 abstain · count corrected, first recorded 7 yes, 2 no, 0 abstain · 1 Mar 2026 · Chair",
      "Count corrected from 7 yes, 2 no, 0 abstain to 6 yes, 3 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · Chair · this count stands",
      "Placement vote in effect · Move it? · removed from the report · carried · 1 yes, 2 no, 0 abstain · count corrected, first recorded 2 yes, 1 no, 0 abstain · Chair",
      "Roll call as corrected: M1: yes, M2: no, M3: no",
      "Roll call as first recorded: M1: yes, M2: yes, M3: no",
      "Count corrected from 2 yes, 1 no, 0 abstain to 1 yes, 2 no, 0 abstain · Reason 4 · source Minutes 4 · 5 Mar 2026 · Chair · this count stands",
      "Roll call corrected: M2: yes → no",
    ]);
  });

  it("names a roll first recorded with a correction once, says when a correction drops the roll or keeps the count", () => {
    const added = decided({
      tally: { yes: 2, no: 0, abstain: 0 },
      corrections: [fix("2", { yes: 1, no: 1, abstain: 0 }, { roll: roll("yes no") })],
    });
    expect(editionDecisionLines(owner([added], "1"), added)).toEqual([
      "Standing decision · Recommended · 1 yes, 1 no, 0 abstain · count corrected, first recorded 2 yes, 0 no, 0 abstain · 1 Mar 2026 · Chair",
      "Roll call as corrected: M1: yes, M2: no",
      "Count corrected from 2 yes, 0 no, 0 abstain to 1 yes, 1 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · Chair · this count stands",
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
      "Standing decision · Recommended · 1 yes, 1 no, 0 abstain · count corrected · 1 Mar 2026 · Chair",
      "Roll call as first recorded and as corrected: M1: yes, M2: no",
      "Correction kept the count at 1 yes, 1 no, 0 abstain · Reason 2 · source Minutes 2 · 5 Mar 2026 · Chair",
      "Roll call corrected: M1: yes → no, M2: no → yes",
      "Count corrected from 1 yes, 1 no, 0 abstain to 0 yes, 2 no, 0 abstain · Reason 3 · source Minutes 3 · 5 Mar 2026 · Chair",
      "Roll call not recorded with this correction",
      "Count corrected from 0 yes, 2 no, 0 abstain to 1 yes, 1 no, 0 abstain · Reason 4 · source Minutes 4 · 5 Mar 2026 · Chair · this count stands",
      "Roll call first recorded with this correction (shown as corrected)",
    ]);
  });

  it("takes the count from a roll recorded without a tally, corrected or not", () => {
    const e = decided({ tally: undefined, roll: roll("yes yes no"), corrections: [fix("2", { yes: 1, no: 2, abstain: 0 })] });
    expect(editionDecisionLines(owner([e], "1"), e)[0]).toBe(
      "Standing decision · Recommended · 1 yes, 2 no, 0 abstain · count corrected, first recorded 2 yes, 1 no, 0 abstain · 1 Mar 2026 · Chair",
    );
    const plain = decided({ tally: undefined, roll: roll("yes yes no") });
    expect(editionDecisionLines(owner([plain], "1"), plain)[0]).toBe(
      "Standing decision · Recommended · 2 yes, 1 no, 0 abstain · 1 Mar 2026 · Chair",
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
  expect(out).toContain("\nAda · Reservation: the last clause only\n");
  expect(out).toContain("\nBea\n");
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
