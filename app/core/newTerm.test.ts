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
  closeWords,
  markRecommended,
  handoverMarkdown,
  originText,
  ratifyStatuses,
  rowChoice,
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

  it("says one the new text holds under a numbered heading is in it, not that it waits for Update", () => {
    const { set, c } = fixture();
    const doc = set.documents[0]!;
    const base = { sha: "numbered", text: "## Article I. Dues\n\n### Sec. 1. Rates\n\nTen.\n\n### Sec. 2. Paying Late\n\nFive days.\n" };
    const before = "## Article I. Dues\n\n### Sec. 1. Rates\n\nTen.\n\n";
    const row = (lines: string[]) => {
      const proposals = set.proposals.map((p) =>
        p.number === c.number
          ? { ...p, behind: { onto: "adopted", result: "rebased", written: { [doc.id]: { base: before, edits: [[6, 6, lines]] } } } }
          : p,
      );
      return closeRows({ ...set, documents: [{ ...doc, base }], proposals } as unknown as SetSnapshot).find((r) => r.number === c.number)!;
    };
    expect(row(["### Paying Late", "", "Five days.", ""])).toMatchObject({ behind: "empty", suggested: { kind: "close" } });
    expect(row(["### Paying Late", "", "Six days.", ""])).toMatchObject({ behind: "rebased", suggested: { kind: "carry" } });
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

describe("closeRows: rows with an outcome of their own", () => {
  const with_ = (set: SetSnapshot, over: Record<string, Partial<SnapProposal>>) =>
    ({ ...set, proposals: set.proposals.map((p) => ({ ...p, ...over[p.id] })) }) as SetSnapshot;
  const row = (set: SetSnapshot, id: string) => closeRows(set).find((r) => r.id === id)!;

  it("groups what the committee decided against apart from what it never decided, and names a status that carries forward", () => {
    const { set, c, d } = fixture();
    const statuses = [
      ...set.config.statuses,
      { id: "no", label: "Not recommended", applies_to: ["proposal"], decided: true, carry_forward: true },
    ];
    const s = with_({ ...set, config: { ...set.config, statuses } } as SetSnapshot, {
      [c.id]: {
        status: "no",
        locked: true,
        statusHistory: [{ id: "n1", status: "no", date: "2026-05-01", withoutObjection: true }] as never,
      },
      [d.id]: { status: "hold", behind: undefined },
    });
    expect(row(s, c.id)).toMatchObject({ group: "declined", suggested: { kind: "carry" }, carries: "Not recommended" });
    expect(row(s, d.id)).toMatchObject({ group: "held" });
    expect(handoverMarkdown(s, closeRows(s), new Map())).toContain(`## Not recommended\n\n- #${c.number} (`);
  });

  it("lists a signed minority report on another decision as printed with the report", () => {
    const { set, a, c } = fixture();
    const minorityReport = { for: a.id, declaredAt: "2026-05-02T00:00:00Z", signers: [{ name: "Pat" }] };
    const s = with_(set, { [c.id]: { minorityReport } as Partial<SnapProposal> });
    expect(row(s, c.id)).toMatchObject({ group: "minority", decision: "Printed with the report" });
    const md = handoverMarkdown(s, closeRows(s), new Map());
    expect(md).toContain(`## Minority reports\n\n- #${c.number} (`);
  });

  it("fills in the outcome of an amendment its parent took in, before and after the import, and of no other", () => {
    const { set, a, e } = fixture();
    const text = "One.\nTwo.\nThree.\n";
    const taken = (parent: Partial<SnapProposal>, child: Partial<SnapProposal>) =>
      row(with_(set, { [a.id]: parent, [e.id]: child }), e.id).taken;
    const note = `Its wording was taken into #${a.id}.`;
    expect(taken({}, { behind: { onto: a.id, result: "empty" } })).toBe(note);
    // The parent was adopted as written: both are in the text, and the amendment is no longer "empty" against it.
    expect(
      taken(
        { edits: {}, blanks: {}, behind: { onto: "adopted", result: "empty" } },
        { edits: {}, blanks: {}, behind: { onto: a.id, result: "rebased" } },
      ),
    ).toBe(note);
    // The parent was adopted with changes, so neither fits: each is read on its own earlier text.
    const apart = (onto: string, words: string) =>
      ({ behind: { onto, result: "conflict", written: { bylaws: { base: text, edits: [[0, 1, [words]]] } } } }) as Partial<SnapProposal>;
    expect(taken(apart("adopted", "Uno."), apart(a.id, "Uno."))).toBe(note);
    expect(taken(apart("adopted", "Uno."), apart(a.id, "Une."))).toBeUndefined();
    expect(taken({}, {})).toBeUndefined();
  });
});

describe("the close form", () => {
  it("follows what a row suggests once the text is imported, and keeps what the admin chose or typed", () => {
    const before = { suggested: { kind: "carry" as const } };
    const after = { suggested: { kind: "close" as const }, taken: "Its wording was taken into #W." };
    const opened = rowChoice(before);
    expect(opened).toMatchObject({ outcome: "carry", note: "" });
    expect(rowChoice(after, opened)).toMatchObject({ outcome: "close", note: after.taken });
    expect(rowChoice(after, { ...opened, note: "Failed" })).toMatchObject({ outcome: "close", note: "Failed" });
    expect(rowChoice(after, { ...rowChoice(after), outcome: "carry", note: "" })).toMatchObject({ outcome: "carry", note: "" });
  });

  it("names what is carried and what has no outcome before the close", () => {
    const rows = [
      { number: 1, id: "L", group: "held" as const },
      { number: 2, id: "R", group: "reserve" as const },
      { number: 3, id: "M.a1", group: "amendment" as const },
      { number: 4, id: "Q", group: "minority" as const },
      { number: 5, id: "B", group: "recommended" as const },
    ];
    const choice = Object.fromEntries(rows.map((r) => [r.number, { outcome: "close", note: "" }]));
    choice[1] = { outcome: "carry", note: "" };
    choice[5] = { outcome: "close", note: "Failed" };
    expect(closeWords(rows, choice, "2028")).toEqual({
      close: "Close 5 proposals and carry 1 into 2028: #L.",
      missing: "2 proposals have no outcome: #R, #M.a1.",
    });
    expect(closeWords(rows.slice(4), choice, "2028")).toEqual({ close: "Close 1 proposal.", missing: "" });
    expect(closeWords([], {}, "2028")).toEqual({ close: "", missing: "" });
  });
});

describe("origin and notes", () => {
  it("adds why it was last held over, and still knows the origin it was made from", () => {
    const old = { number: 19, id: "S", cycle: "2027" };
    const held = "Clashes with the new quiet hours in #O.";
    for (const [note, want] of [
      [undefined, `Carried forward from #19 (S), 2027: Held over with the reason “${held}”`],
      ["Put off", `Carried forward from #19 (S), 2027: Put off. Held over with the reason “${held}”`],
      ["Put off.", `Carried forward from #19 (S), 2027: Put off. Held over with the reason “${held}”`],
    ] as const) {
      const origin = originText(old, undefined, note, held);
      expect(origin).toBe(want);
    }
  });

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
  expect(out).toContain("Depends on: After #2");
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

it("says of every result recorded for several that it was one, the first of them too", async () => {
  const events = backup.statusEvents as Array<Record<string, unknown>>;
  const first = events[0]!;
  const later = { ...first, id: 90, proposal_id: "B", group_event_id: first["id"] };
  events.push(later);
  try {
    const out = (await packaged({ ...receipt, included: [1, 2] })).entries["proposals.md"]!;
    expect(out.match(/^- Event (1|90): .* · Taken together, from event: 1 ·/gm)).toHaveLength(2);
    expect(out.match(/Taken together/g)).toHaveLength(2);
  } finally {
    events.splice(events.indexOf(later), 1);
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
    cycle: "2027",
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
  // Downloaded again next year, it leaves out what the committee then has published since.
  const next = { ...edition, slug: "2029-draft-1", cycle: "2029" };
  const { entries, file, verified } = await packaged(archive, [edition, next]);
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

describe("the archive once an outcome was put right", () => {
  const row = {
    number: 1,
    id: "A",
    title: "Amend this",
    status: "keep",
    group: "cut" as const,
    decision: "Keep",
    suggested: { kind: "close" as const },
  };
  const later = (id: number, note: string) => ({
    id,
    set_id: SET,
    proposal_id: "A",
    event_kind: "outcome",
    target_event_id: 3,
    recorder_name: "Marta",
    recorded_date: "2028-01-03",
    note,
  });
  const events = backup.statusEvents as Array<Record<string, unknown>>;

  it("gives the latest outcome with its day in the hand-over and the proposals list, after the roles are cleared too", async () => {
    // Newest first: the order of rows in a backup is not relied on.
    events.push(later(9, "Adopted as recommended."), later(8, "Failed"));
    try {
      const { entries } = await packaged({ ...receipt, included: [1], rows: [row], cleared: true });
      const said = "Outcome: Adopted as recommended, outcome corrected 3 Jan 2028";
      expect(entries["handover.md"]).toContain(said);
      expect(entries["handover.md"]).not.toContain("Not reached");
      expect(entries["proposals.md"]).toContain(said);
      expect(entries["proposals.md"]).toContain("Event 9: Outcome recorded · Applies to event: 3 · Note: Adopted as recommended.");
      expect(entries["proposals.md"]).toContain("Note: Not reached");
      expect(entries["report.md"]).toBe("Frozen report");
    } finally {
      events.splice(-2);
    }
  });

  it("keeps markup typed as an outcome as plain text on one line", async () => {
    events.push(later(8, `${">".repeat(200)} **${"w".repeat(250)}** <b>`));
    try {
      const { entries } = await packaged({ ...receipt, included: [1], rows: [row] });
      const line = entries["handover.md"]!.split("\n").find((l) => l.includes("Outcome: "))!;
      expect(line).toContain(`${"\\>".repeat(200)} \\*\\*${"w".repeat(250)}\\*\\* \\<b\\>, outcome corrected`);
    } finally {
      events.pop();
    }
  });

  it("prints under Final wording the passages a proposal changes, not the document", async () => {
    const revision = backup.proposalRevisions[0]! as Record<string, unknown>;
    const [changes, docText] = [revision["changes_json"], backup.documents[0]!.text];
    const doc = (words: string) => `---\ntitle: Bylaws\n---\n\n# Bylaws\n\nFirst.\n${words}\nLast.\n`;
    backup.documents[0]!.text = doc("Old words.");
    revision["changes_json"] = JSON.stringify([{ docId: "bylaws", baseSha: "base", text: doc("New words.") }]);
    try {
      const out = (await packaged({ ...receipt, included: [1] })).entries["proposals.md"]!;
      const final = out.split("### Final wording")[1]!.split("### Revisions")[0]!;
      expect(final).toContain("Current (line 8)\n\n    Old words.\n\nProposed\n\n    New words.");
      expect(final).not.toMatch(/title: Bylaws|First\.|Last\./);
    } finally {
      revision["changes_json"] = changes;
      backup.documents[0]!.text = docText;
    }
  });
});

describe("markRecommended", () => {
  it("does not count an amendment that arrived with its outcome among those left", () => {
    const rows = [
      { number: 1, group: "amendment" as const, taken: "Its wording was taken into #W." },
      { number: 2, group: "declined" as const },
      { number: 3, group: "minority" as const },
    ];
    const choice = Object.fromEntries(rows.map((r) => [r.number, { outcome: "close", note: r.taken ?? "" }]));
    expect(markRecommended(rows, choice).said).toBe("Marked 0. Left as they were: 1 not recommended, 1 printed with the report.");
    choice[1]!.note = "";
    expect(markRecommended(rows, choice).said).toContain("1 in Amendments");
  });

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
