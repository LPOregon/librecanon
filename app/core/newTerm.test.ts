import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BACKUP_FORMAT, BACKUP_TABLES, readBackup } from "./backupFile";
import { BACKUP_FORMAT_V } from "./snapshot";
import {
  packageCycleArchive,
  closeNote,
  type CycleArchive,
  closeRows,
  markRecommended,
  handoverMarkdown,
  originText,
  ratifyStatuses,
} from "./newTerm";
import type { EditionDoc, PlacementEntry, SetSnapshot, SnapProposal, Snapshot } from "./snapshot";

const lpNational = (): SetSnapshot =>
  (JSON.parse(readFileSync(fileURLToPath(new URL("../public/data/snapshot.json", import.meta.url)), "utf-8")) as Snapshot).sets.find(
    (s) => s.id === "lp-national",
  )!;

const decided = (p: SnapProposal, status: string, extra: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    ...p,
    status,
    locked: true,
    statusHistory: [{ id: `d${p.number}`, status, tally: { yes: 7, no: 2, abstain: 0 }, date: "2026-05-01" }],
    ...extra,
  }) as SnapProposal;
const cutVote = (decision: string): PlacementEntry => ({
  id: "v1",
  decision,
  question: "Remove it from the report?",
  placement: "cut",
  carried: true,
  boundRev: 1,
  by: "Chair",
  note: "Out of scope for this convention",
  withoutObjection: true,
});

function fixture() {
  const s = lpNational();
  const [a, b, c, d, e] = s.proposals;
  const proposals = [
    decided(a!, "keep"),
    decided(b!, "keep", { placementHistory: [cutVote(`d${b!.number}`)] }),
    { ...c!, status: "hold" },
    { ...d!, status: "hold", behind: { onto: "adopted", result: "empty" } },
    { ...e!, title: "Fix *bold* [link](x) <b>", parentId: a!.id, status: "pending" },
    { ...s.proposals[5]!, state: "closed" },
  ] as SnapProposal[];
  return { set: { ...s, proposals } as SetSnapshot, a: a!, b: b!, c: c!, d: d!, e: e! };
}

describe("closeRows", () => {
  it("groups each open proposal by where it stands and suggests carry or close", () => {
    const { set, a, b, c, d, e } = fixture();
    const rows = closeRows(set);
    // Top-level ones by number, then amendments; the closed one is left out.
    expect(rows.map((r) => r.number)).toEqual([a.number, b.number, c.number, d.number, e.number]);
    const by = new Map(rows.map((r) => [r.number, r]));
    expect(by.get(a.number)).toMatchObject({ group: "recommended", suggested: { kind: "close" } });
    expect(by.get(b.number)).toMatchObject({ group: "cut", reason: "Out of scope for this convention", suggested: { kind: "close" } });
    expect(by.get(c.number)).toMatchObject({ group: "held", suggested: { kind: "carry" } });
    expect(by.get(d.number)).toMatchObject({ group: "held", behind: "empty", suggested: { kind: "close" } });
    expect(by.get(e.number)).toMatchObject({ group: "amendment", suggested: { kind: "close" } });
  });

  it("says a recommended wording that cannot be read is unread, not different", () => {
    const { set, a } = fixture();
    const proposals = set.proposals.map((p) => (p.number === a.number ? { ...p, edits: {} } : p));
    const row = closeRows({ ...set, proposals }).find((r) => r.number === a.number)!;
    expect(row).toMatchObject({ group: "recommended", unread: true });
    expect(row.differs).toBeUndefined();
  });

  it("never suggests carrying an amendment, even under a carry-forward status", () => {
    const { set, a, e } = fixture();
    const held = {
      ...set,
      proposals: set.proposals.map((p) => (p.number === e.number ? { ...p, parentId: a.id, status: "hold" } : p)),
    } as SetSnapshot;
    expect(closeRows(held).find((r) => r.number === e.number)?.suggested).toEqual({ kind: "close" });
  });

  it("suggests carrying what the committee never decided, and lets a declined one follow carry_forward", () => {
    const { set, c, d, e } = fixture();
    // c is open and undecided, d is undecided with its change already in the text, e is an amendment.
    const open = (status: string, carry_forward?: boolean) => {
      const statuses = [
        ...set.config.statuses.filter((x) => x.id !== "new" && x.id !== "declined"),
        { id: "new", label: "New", applies_to: ["proposal"] },
        { id: "declined", label: "Declined", applies_to: ["proposal"], decided: true, carry_forward },
      ];
      const proposals = set.proposals.map((p) => ([c.number, d.number, e.number].includes(p.number) ? { ...p, status } : p));
      const rows = closeRows({ ...set, config: { ...set.config, statuses }, proposals } as SetSnapshot);
      return [c.number, d.number, e.number].map((n) => rows.find((r) => r.number === n)!.suggested.kind);
    };
    expect(open("new")).toEqual(["carry", "close", "close"]);
    expect(open("declined")).toEqual(["close", "close", "close"]);
    expect(open("declined", true)).toEqual(["carry", "close", "close"]);
  });

  it("suggests closing a minority report that asks for no change", () => {
    const { set, a, c } = fixture();
    const minorityReport = { for: a.id, declaredAt: "2026-05-02T00:00:00Z", signers: [] };
    const reports = (edits: SnapProposal["edits"]) =>
      closeRows({ ...set, proposals: set.proposals.map((p) => (p.id === c.id ? { ...p, minorityReport, edits } : p)) } as SetSnapshot).find(
        (r) => r.id === c.id,
      )?.suggested.kind;
    expect(reports(c.edits)).toBe("carry");
    expect(reports({})).toBe("close");
  });

  it("uses the cut vote's question when it has no note", () => {
    const { set, b } = fixture();
    const vote = { ...cutVote(`d${b.number}`), note: undefined };
    const s = {
      ...set,
      proposals: set.proposals.map((p) => (p.number === b.number ? { ...p, placementHistory: [vote] } : p)),
    } as SetSnapshot;
    expect(closeRows(s).find((r) => r.number === b.number)?.reason).toBe("Remove it from the report?");
  });
});

describe("origin and notes", () => {
  it("names the old number, id, cycle, report number, first passage and outcome", () => {
    expect(originText({ number: 12, id: "C", cycle: "2027", reportNumber: "3" }, "2027", "Not reached")).toBe(
      "Carried forward from #12 (C), 2027, report 3, passed-first 2027: Not reached",
    );
    expect(originText({ number: 4, id: "B", cycle: "2024-26" }, undefined)).toBe("Carried forward from #4 (B), 2024-26");
  });
  it("records what a carried proposal became on the old one's close", () => {
    expect(closeNote("", 31)).toBe("Carried forward as #31");
    expect(closeNote("Not reached", 31)).toBe("Not reached; carried forward as #31");
    expect(closeNote("Failed")).toBe("Failed");
    expect(closeNote("")).toBeNull();
  });
  it("offers only decided package statuses for proposals as the ratify status", () => {
    expect(ratifyStatuses(lpNational()).map((s) => s.id)).toEqual(["keep"]);
  });
});

describe("handoverMarkdown", () => {
  it("lists every group under its heading with the standing decision, reason and outcome, and escapes titles", () => {
    const { set, a, c } = fixture();
    const rows = closeRows(set);
    const outcomes = new Map([
      [a.number, { outcome: { kind: "close" as const }, note: "Not reached" }],
      [c.number, { outcome: { kind: "carry" as const }, note: "" }],
    ]);
    const md = handoverMarkdown(set, rows, outcomes, [{ from: c.number, number: 99, id: "Q" }]);
    for (const h of ["## Recommended", "## Removed from the report", "## Held or undecided", "## Amendments", "## Carried forward as"])
      expect(md).toContain(h);
    expect(md).not.toContain("## If time permits");
    expect(md).toContain(`#${a.number} (${a.id})`);
    expect(md).toContain("Keep · 7 yes, 2 no, 0 abstain · 1 May 2026 — Outcome: Not reached");
    expect(md).toContain("Reason: Out of scope for this convention");
    expect(md).toContain(`- #${c.id} → #Q`);
    expect(md).toContain("Fix \\*bold\\* \\[link\\](x) \\<b\\>");
  });
});

const backup = {
  proposals: [
    {
      set_id: "lp-national",
      id: "A",
      number: 1,
      cycle: "2027",
      current_rev: 2,
      proposer_name: "Pat",
      status_id: "keep",
      state: "cycle-closed",
    },
    {
      set_id: "lp-national",
      id: "B",
      number: 2,
      cycle: "2027",
      current_rev: 1,
      proposer_name: "Lee",
      status_id: "hold",
      state: "withdrawn",
    },
    { set_id: "lp-national", id: "C", number: 3, cycle: "2029" },
    { set_id: "other", id: "D", number: 4, cycle: "2027" },
  ],
  proposalRevisions: [
    {
      set_id: "lp-national",
      proposal_id: "A",
      rev: 2,
      title: "# heading [link](x) <b>",
      origin_text: "2025 report",
      editor_name: "Chris",
      reason: "edit",
      created_at: "2026-05-02",
      changes_json: '[{"docId":"bylaws","baseSha":"base","text":"Newest."}]',
      sections_json: '[{"heading":"Reason","text":"New rationale"}]',
      condition_text: "After #2",
      alternatives_json: '["C"]',
      blanks_json: '{"n":{"label":"Days","candidates":["10"]}}',
    },
    {
      set_id: "lp-national",
      proposal_id: "A",
      rev: 1,
      title: "Earlier",
      editor_name: "Pat",
      reason: "file",
      created_at: "2026-05-01",
      changes_json: '[{"docId":"bylaws","baseSha":"base","text":"Earlier."}]',
      sections_json: "[]",
    },
    { set_id: "lp-national", proposal_id: "B", rev: 1, title: "Withdrawn item", changes_json: "[]", sections_json: "[]" },
  ],
  documents: [{ set_id: "lp-national", id: "bylaws", title: "Bylaws", sha: "base", text: "Original." }],
  baseTexts: [],
  statusEvents: [
    {
      id: 1,
      set_id: "lp-national",
      proposal_id: "A",
      event_kind: "status",
      status_id: "keep",
      tally_json: '{"yes":7,"no":2,"abstain":0}',
      bound_rev: 1,
      recorder_name: "Chair",
    },
    {
      id: 2,
      set_id: "lp-national",
      proposal_id: "A",
      event_kind: "placement",
      placement: "cut",
      carried: 1,
      target_event_id: 1,
      question: "Remove it?",
    },
    { id: 3, set_id: "lp-national", proposal_id: "A", event_kind: "cycle-closed", note: "Not reached" },
    { id: 4, set_id: "lp-national", proposal_id: "B", event_kind: "held-over" },
    { id: 5, set_id: "lp-national", proposal_id: "B", event_kind: "hold-undone", target_event_id: 4 },
  ],
  comments: [
    {
      id: 1,
      set_id: "lp-national",
      proposal_id: "A",
      author_name: "Lee",
      quote: "Original.",
      body: "# heading\n[link](x) <b>",
      created_at: "2026-05-02",
    },
  ],
};

it("makes the cycle's cut and withdrawn proposals readable with all wording, events and discussion", async () => {
  const out = (await packaged({ ...receipt, included: [1, 2] })).entries["proposals.md"]!;
  expect(out).toContain("## #1 (A) \\# heading \\[link\\](x) \\<b\\>");
  expect(out).toContain("## #2 (B) Withdrawn item");
  expect(out).toContain("State: withdrawn");
  expect(out).not.toMatch(/## #[34]/);
  expect(out).toContain("placement · cut · carried");
  expect(out).toContain("7 yes, 2 no, 0 abstain");
  expect(out).toContain("Note: Not reached");
  expect(out).toContain("Event 5: Hold-over taken back · Applies to event: 4");
  expect(out).toContain("**Lee** · 2026-05-02");
  expect(out).toContain("    # heading\n    [link](x) <b>");
  expect(out).toContain("    Original.");
  expect(out).toContain("    Earlier.");
  expect(out).toContain("    Newest.");
  expect(out).toContain("    New rationale");
  expect(out).toContain("Adoption condition: After \\#2");
  expect(out).toContain("Competing versions: C");
  expect(out).toContain("Blank n: Days · Options: 10");
  expect(out.indexOf("#### Revision 1")).toBeLessThan(out.indexOf("#### Revision 2"));
});

it("writes an amended decision's event as its status's configuration words it", async () => {
  const event = backup.statusEvents[0]! as Record<string, unknown>;
  event["as_amended"] = 1;
  try {
    const cut: CycleArchive = { ...receipt, included: [1], statuses: [["keep", "Declined", true]] };
    expect((await packaged(cut)).entries["proposals.md"]).toContain("Declined · with its amendments");
    const kept: CycleArchive = { ...receipt, included: [1], statuses: [["keep", "Keep", false]] };
    expect((await packaged(kept)).entries["proposals.md"]).toContain("Keep · as amended");
  } finally {
    delete event["as_amended"];
  }
});

it("packages the backup and readable records with the rendered edition views", async () => {
  const archive: CycleArchive = {
    ...receipt,
    included: [1, 2],
    rows: [
      { number: 1, id: "A", title: "Amend this", status: "keep", group: "cut", decision: "Recommended", suggested: { kind: "close" } },
    ],
  };
  const edition: EditionDoc = {
    v: 2,
    publishedAt: "2026-05-01T00:00:00Z",
    organization: "Org",
    committee: "Committee",
    cycle: "2029",
    baseTexts: {},
    set: SET,
    slug: "final-1",
    name: "Final",
    designation: "final",
    date: "2026-05-01",
    publishedBy: "Chair",
    package: [],
    composite: { included: false, reason: "None" },
    proposals: [],
    documents: [],
  };
  const { entries, file, verified } = await packaged(archive, [edition]);
  expect(verified).toBe(true);
  expect(Object.keys(entries)).toEqual([
    "backup.json",
    "handover.md",
    "report.md",
    "proposals.md",
    "editions/final-1-report.md",
    "editions/final-1-notice.md",
  ]);
  expect(entries["backup.json"]).toBe(file);
  expect(entries["handover.md"]).toContain("Outcome: Not reached");
  expect(entries["report.md"]).toBe("Frozen report");
  expect(entries["proposals.md"]).toContain("Withdrawn item");
});

const SET = "lp-national";
const receipt: CycleArchive = {
  id: "11111111-1111-4111-8111-111111111111",
  cycle: "2029",
  previous: "2027",
  closed: 0,
  cleared: false,
  carried: [],
  name: "Committee",
  cutoff: 2,
  included: [],
  statuses: [],
  report: "Frozen report",
  rows: [],
};

/** The cycle archive of `backup` under this close receipt, unzipped. */
async function packaged(archive: CycleArchive, editions: EditionDoc[] = []) {
  const file = JSON.stringify({
    format: BACKUP_FORMAT,
    v: BACKUP_FORMAT_V,
    exportedAt: "2026-12-05T00:00:00Z",
    instanceSettings: {},
    ...Object.fromEntries(BACKUP_TABLES.map((table) => [table, []])),
    ...backup,
    sets: [{ id: SET, new_term_json: JSON.stringify({ ...archive, closed: archive.rows.length }) }],
  });
  let verified = false;
  const zip = await packageCycleArchive(
    {
      version: 1,
      items: readBackup(new Blob([file])),
      async verify() {
        verified = true;
      },
    },
    SET,
    editions,
    archive.id,
    new AbortController().signal,
  );
  return { entries: zipEntries(Buffer.from(await zip.arrayBuffer())), file, verified };
}

function zipEntries(zip: Buffer): Record<string, string> {
  const entries: Record<string, string> = {};
  for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
    const size = zip.readUInt32LE(at + 18);
    const start = at + 30 + zip.readUInt16LE(at + 26);
    entries[zip.toString("utf8", at + 30, start)] = zip.toString("utf8", start, start + size);
    at = start + size;
  }
  return entries;
}

describe("markRecommended", () => {
  it("marks only recommended rows with no note and not set to Carry, and says what it left", () => {
    const groups = ["recommended", "recommended", "recommended", "reserve", "reserve", "cut", "held", "amendment"] as const;
    const choice = Object.fromEntries(groups.map((_, i) => [i + 1, { outcome: "close", note: "" }]));
    choice[2] = { outcome: "carry", note: "" };
    choice[3] = { outcome: "close", note: "Failed" };
    const rows = groups.map((group, i) => ({ number: i + 1, group }));
    expect(markRecommended(rows, choice)).toEqual({
      mark: [1],
      said: "Marked 1. Left as they were: 1 set to Carry, 1 with a note already, 2 marked if time permits, 1 removed from the report, 1 held or undecided, 1 in Amendments.",
    });
    expect(markRecommended(rows.slice(0, 1), choice).said).toBe("Marked 1.");
    expect(markRecommended([{ number: 1, group: "recommended", differs: true }], choice)).toEqual({
      mark: [],
      said: "Marked 0. Left as they were: 1 with wording the adopted text differs from.",
    });
    expect(markRecommended([{ number: 1, group: "recommended", unread: true }], choice)).toEqual({
      mark: [],
      said: "Marked 0. Left as they were: 1 with wording that cannot be read.",
    });
  });
});
