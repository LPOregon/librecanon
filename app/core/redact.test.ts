// Redaction (SPEC §15, Visibility): every structured name becomes "Committee member"; prose is left alone.
import { describe, expect, it } from "vitest";
import { ANONYMOUS, redactEdition, redactSnapshot } from "./redact";
import type { EditionExtras } from "./edition";
import type { EditionDoc, SnapProposal, Snapshot, StatusEntry, Wording } from "./snapshot";

/** Every place a person's name can sit, each with a unique sentinel the output must never contain. */
const NAMES = [
  "S-author",
  "S-status-by",
  "S-roll-voter",
  "S-consider-by",
  "S-state-by",
  "S-comment-by",
  "S-signer-1",
  "S-signer-2",
  "S-declarer",
  "S-frozen-declarer",
  "S-edition-by",
  "S-frozen-author",
  "S-frozen-status-by",
  "S-frozen-signer",
  "S-frozen-consider-by",
  "S-frozen-roll",
] as const;

const proposal = (over: Partial<SnapProposal> = {}): SnapProposal => ({
  id: "A",
  title: "Move the seat",
  number: 1,
  state: "open",
  author: "S-author",
  cycle: "2027",
  status: "recommended",
  statusHistory: [
    {
      id: "5",
      status: "recommended",
      date: "2026-11-12",
      by: "S-status-by",
      note: "9-3-1 (prose stays)",
      tally: { yes: 9, no: 3, abstain: 1 },
      ballot: "paper",
      roll: [{ member: "S-roll-voter", vote: "yes" }],
      withoutObjection: true,
      asAmended: true,
      reconsiders: "4",
      boundRev: 1,
    },
  ],
  considerationHistory: [
    { id: "5", action: "release", boundRev: 1, by: "S-consider-by", date: "2026-11-11", authorization: "By consent (prose stays)" },
  ],
  stateHistory: [{ id: "1", event: "withdraw", by: "S-state-by", date: "2026-11-13", note: "Superseded (prose stays)" }],
  reportNumber: "7",
  origin: "2024 report",
  minorityReport: {
    for: "B",
    declaredBy: "S-declarer",
    declaredAt: "2026-11-20T00:00:00Z",
    signers: [{ name: "S-signer-1", note: "Except the proviso (prose stays)" }, { name: "S-signer-2" }],
  },
  revision: 2,
  parentId: "P",
  depth: 1,
  alternatives: ["B"],
  condition: "If funded",
  locked: true,
  blanks: { fee: { label: "Fee", candidates: ["$5"] } },
  body: [{ heading: "Justification", text: "Because (prose stays)." }],
  edits: { bylaws: [[1, 2, ["New line."]]] },
  behind: { onto: "P", result: "rebased" },
  comments: [
    { by: "S-comment-by", createdAt: "2026-11-10", quote: "quoted (prose stays)", body: "Comment (prose stays)." },
    { id: 2, by: "S-comment-by", createdAt: "2026-11-11", body: "Reply (prose stays).", replyTo: 1, withdrawnAt: "2026-11-12" },
  ],
  updatedAt: "2026-11-14",
  ...over,
});

const snapshot = (): Snapshot => ({
  v: 2,
  revision: 5,
  generatedAt: "2026-11-17T00:00:00Z",
  visibility: "redacted",
  minorityReport: { allowed: true, minSigners: 1 },
  easterEggs: true,
  sets: [
    {
      id: "birthday-party",
      config: {
        v: 2,
        id: "birthday-party",
        name: "TBP",
        short: "birthday-party",
        cycle: "2027",
        statuses: [],
        template: [],
        documents: [],
      },
      documents: [{ id: "bylaws", base: { sha: "x", text: "# T\n" } }],
      proposals: [proposal()],
      editions: [{ slug: "draft-1", name: "Draft 1", designation: "draft", date: "2026-11-15", publishedBy: "S-edition-by" }],
    },
  ],
});

const edition = (): EditionDoc => ({
  v: 2,
  set: "birthday-party",
  slug: "draft-1",
  name: "Draft 1",
  designation: "draft",
  date: "2026-11-15",
  publishedBy: "S-edition-by",
  notes: "Notes (prose stays)",
  publishedAt: "2026-11-15T00:00:00Z",
  organization: "Org",
  committee: "Committee",
  cycle: "2027",
  baseTexts: {},
  package: ["A"],
  composite: { included: false, reason: "Conflicting recommendations" },
  documents: [{ id: "bylaws", sha: "x", title: "Bylaws" }],
  proposals: [
    {
      id: "A",
      title: "Move the seat",
      number: 1,
      author: "S-frozen-author",
      cycle: "2027",
      status: "recommended",
      revision: 2,
      blanks: { fee: { label: "Fee", candidates: ["$5"] } },
      body: [{ heading: "Justification", text: "Because." }],
      edits: {},
      statusHistory: [
        {
          id: "6",
          status: "recommended",
          by: "S-frozen-status-by",
          tally: { yes: 1, no: 0, abstain: 0 },
          roll: [{ member: "S-frozen-roll", vote: "yes" }],
        },
      ],
      considerationHistory: [{ id: "5", action: "begin", boundRev: 1, by: "S-frozen-consider-by", date: "2026-11-11" }],
      minorityReport: {
        for: "B",
        declaredBy: "S-frozen-declarer",
        declaredAt: "2026-11-20T00:00:00Z",
        signers: [{ name: "S-frozen-signer", note: "Frozen note (prose stays)" }],
      },
    },
  ],
});

describe("redactSnapshot", () => {
  it("leaves no name anywhere in the serialized snapshot", () => {
    const text = JSON.stringify(redactSnapshot(snapshot()));
    for (const name of NAMES) expect(text, name).not.toContain(name);
  });

  it("replaces each structured name with the anonymous label, keeping counts and structure", () => {
    const [p] = redactSnapshot(snapshot()).sets[0]!.proposals;
    expect(p?.author).toBe(ANONYMOUS);
    expect(p?.statusHistory[0]?.by).toBe(ANONYMOUS);
    expect(p?.considerationHistory[0]?.by).toBe(ANONYMOUS);
    expect(p?.stateHistory[0]?.by).toBe(ANONYMOUS);
    expect(p?.comments[0]?.by).toBe(ANONYMOUS);
    // A reply's link and a withdrawal carry no identity, so both stay.
    expect(p?.comments[1]).toEqual({
      id: 2,
      by: ANONYMOUS,
      createdAt: "2026-11-11",
      body: "Reply (prose stays).",
      replyTo: 1,
      withdrawnAt: "2026-11-12",
    });
    expect(p?.minorityReport).toEqual({
      for: "B",
      declaredBy: ANONYMOUS,
      declaredAt: "2026-11-20T00:00:00Z",
      signers: [{ name: ANONYMOUS, note: "Except the proviso (prose stays)" }, { name: ANONYMOUS }],
    });
    expect(redactSnapshot(snapshot()).sets[0]?.editions[0]?.publishedBy).toBe(ANONYMOUS);
  });

  it("keeps a status event id and the date a proposal's wording was last revised", () => {
    const base = snapshot();
    const p = base.sets[0]!.proposals[0]!;
    p.statusHistory[0]!.id = "7";
    p.revisedAt = "2026-11-01T00:00:00Z";
    p.restatedAt = "2026-11-02T00:00:00Z";
    p.rewordedAt = "2026-11-01T00:00:00Z";
    p.wordingFrom = 1;
    const [out] = redactSnapshot(base).sets[0]!.proposals;
    expect(out?.statusHistory[0]?.id).toBe("7");
    expect(out?.revisedAt).toBe("2026-11-01T00:00:00Z");
    expect(out?.restatedAt).toBe("2026-11-02T00:00:00Z");
    expect(out?.rewordedAt).toBe("2026-11-01T00:00:00Z");
    expect(out?.wordingFrom).toBe(1);
  });

  it("keeps which hold an undo takes back", () => {
    const base = snapshot();
    base.sets[0]!.proposals[0]!.stateHistory.push({ id: "2", event: "hold-undone", undoes: "1", by: "S-state-by", date: "2026-11-14" });
    expect(redactSnapshot(base).sets[0]!.proposals[0]!.stateHistory[1]?.undoes).toBe("1");
    // The one state note the program writes with two names in it.
    base.sets[0]!.proposals[0]!.stateHistory.push({
      id: "3",
      event: "assigned",
      by: "S-state-by",
      date: "2026-11-15",
      note: "From S-old to S-new",
    });
    const redacted = redactSnapshot(base).sets[0]!.proposals[0]!.stateHistory;
    expect(redacted[2]).toEqual({ id: "3", event: "assigned", by: ANONYMOUS, date: "2026-11-15" });
    expect(redacted[0]?.note).toBe("Superseded (prose stays)");
  });

  it("drops a roll call, which is only names, and keeps the tally computed from it", () => {
    const entry = redactSnapshot(snapshot()).sets[0]!.proposals[0]!.statusHistory[0]!;
    expect(entry.roll).toBeUndefined();
    expect(entry.tally).toEqual({ yes: 9, no: 3, abstain: 1 });
    expect(entry).toMatchObject({ withoutObjection: true, asAmended: true, reconsiders: "4", boundRev: 1, ballot: "paper" });
  });

  it("leaves prose, text and edits untouched", () => {
    const [p] = redactSnapshot(snapshot()).sets[0]!.proposals;
    const text = JSON.stringify(p);
    for (const prose of [
      "9-3-1 (prose stays)",
      "By consent (prose stays)",
      "Superseded (prose stays)",
      "Because (prose stays)",
      "quoted (prose stays)",
      "Comment (prose stays)",
    ])
      expect(text).toContain(prose);
    expect(p?.edits).toEqual({ bylaws: [[1, 2, ["New line."]]] });
    expect(p).toMatchObject({
      id: "A",
      title: "Move the seat",
      number: 1,
      revision: 2,
      parentId: "P",
      depth: 1,
      locked: true,
      behind: { onto: "P", result: "rebased" },
      alternatives: ["B"],
    });
  });

  it("keeps the wording an amendment in conflict is read by, and nothing else of its `behind`", () => {
    const s = snapshot();
    const extra = { by: "S-author", fingerprint: "S-fingerprint" };
    s.sets[0]!.proposals[0]!.behind = {
      onto: "P",
      result: "conflict",
      written: { bylaws: { base: "# T\n\nParent wording (prose stays).\n", edits: [[2, 3, ["Own wording (prose stays)."]]], ...extra } },
      ...extra,
    };
    const [p] = redactSnapshot(s).sets[0]!.proposals;
    expect(p?.behind).toEqual({
      onto: "P",
      result: "conflict",
      written: { bylaws: { base: "# T\n\nParent wording (prose stays).\n", edits: [[2, 3, ["Own wording (prose stays)."]]] } },
    });
    expect(JSON.stringify(p)).not.toContain("S-");
  });

  it("keeps the wording an amendment already in its parent addressed, and nothing else of its `behind`", () => {
    const s = snapshot();
    const extra = { by: "S-author", fingerprint: "S-fingerprint" };
    const read = { base: "# T\n\nParent wording (prose stays).\n", edits: [[2, 3, ["Own wording (prose stays)."]]] as never };
    s.sets[0]!.proposals[0]!.behind = { onto: "P", result: "empty", included: { bylaws: { ...read, ...extra } }, ...extra };
    const [p] = redactSnapshot(s).sets[0]!.proposals;
    expect(p?.behind).toEqual({ onto: "P", result: "empty", included: { bylaws: read } });
    expect(JSON.stringify(p)).not.toContain("S-");
  });

  it("drops an origin that credits a suggester by name, written before the instance was redacted, and keeps any other", () => {
    const withOrigin = (origin: string) => {
      const s = snapshot();
      s.sets[0]!.proposals[0]!.origin = origin;
      const e = edition();
      e.proposals[0]!.origin = origin;
      return [JSON.stringify(redactSnapshot(s)), JSON.stringify(redactEdition(e))];
    };
    for (const text of withOrigin("Suggested by S-suggester")) expect(text).not.toContain("S-suggester");
    for (const text of withOrigin("A 2019 report")) expect(text).toContain("A 2019 report");
  });

  it("hides a field it does not know about, so a future identity field is private by default", () => {
    const sneaky = { ...proposal(), proposer: "S-author", editor: "S-author" } as SnapProposal;
    const s = snapshot();
    s.sets[0]!.proposals = [sneaky];
    const text = JSON.stringify(redactSnapshot(s));
    expect(text).not.toContain("proposer");
    expect(text).not.toContain("editor");
    expect(text).not.toContain("S-author");
  });

  it("does not change its input", () => {
    const s = snapshot();
    redactSnapshot(s);
    expect(JSON.stringify(s)).toContain("S-author");
  });

  it("keeps the instance fields of the snapshot", () => {
    expect(redactSnapshot(snapshot())).toMatchObject({
      v: 2,
      revision: 5,
      visibility: "redacted",
      minorityReport: { allowed: true, minSigners: 1 },
      easterEggs: true,
    });
  });
});

describe("bound wording", () => {
  const wording = (edits: Wording["edits"]): Wording => ({
    boundRev: 2,
    baseShas: { bylaws: "s1" },
    blanks: { amt: { label: "Amount", candidates: ["$5"] } },
    edits,
  });
  const withWording = (w: Wording): Snapshot => {
    const s = snapshot();
    const p = s.sets[0]!.proposals[0]!;
    p.statusHistory = [{ ...p.statusHistory[0]!, wording: w }];
    p.considerationHistory = [{ ...p.considerationHistory[0]!, wording: w }];
    s.sets[0]!.baseTexts = { s1: "old text" };
    return s;
  };

  it("survives redaction as a copy, with the roll still dropped", () => {
    const w = wording({ bylaws: { baseSha: "s1", edits: [[0, 1, ["X"]]] } });
    const input = withWording(w);
    const out = redactSnapshot(input);
    const p = out.sets[0]!.proposals[0]!;
    expect(p.statusHistory[0]!.wording).toEqual(w);
    expect(p.statusHistory[0]!.wording).not.toBe(w);
    expect(p.statusHistory[0]!).not.toHaveProperty("roll");
    expect(p.considerationHistory[0]!.wording).toEqual(w);
    expect(out.sets[0]!.baseTexts).toEqual({ s1: "old text" });
    expect(out.sets[0]!.baseTexts).not.toBe(input.sets[0]!.baseTexts);
  });

  it('keeps "current" and null edits', () => {
    for (const edits of ["current", null] as const)
      expect(redactSnapshot(withWording(wording(edits))).sets[0]!.proposals[0]!.statusHistory[0]!.wording!.edits).toBe(edits);
  });

  it("hides a field it does not know about inside a wording", () => {
    const w = { ...wording("current"), secret: "S-leak" } as Wording;
    expect(JSON.stringify(redactSnapshot(withWording(w)))).not.toContain("S-leak");
  });

  it("leaves no baseTexts key when the set has none", () => {
    expect(redactSnapshot(snapshot()).sets[0]).not.toHaveProperty("baseTexts");
  });

  it("is kept in a frozen edition's histories", () => {
    const e = edition();
    const w = wording("current");
    e.proposals[0]!.statusHistory = [{ ...e.proposals[0]!.statusHistory[0]!, wording: w }];
    e.proposals[0]!.considerationHistory = [{ ...e.proposals[0]!.considerationHistory[0]!, wording: w }];
    const out = redactEdition(e).proposals[0]!;
    expect(out.statusHistory[0]!.wording).toEqual(w);
    expect(out.considerationHistory[0]!.wording).toEqual(w);
  });
});

describe("redactSnapshot, consensus and agreed wording", () => {
  it("keeps the manner, both revisions and the note prose, and drops the recorder's name", () => {
    const base = snapshot();
    const p = base.sets[0]!.proposals[0]!;
    const w = (boundRev: number) => ({ boundRev, baseShas: { bylaws: "x" }, blanks: {}, edits: "current" as const });
    p.statusHistory = [{ id: "8", status: "recommended", by: "S-status-by", consensus: true, boundRev: 2 }];
    p.considerationHistory = [
      {
        id: "9",
        action: "agree",
        boundRev: 2,
        wording: w(2),
        fromRev: 1,
        fromWording: w(1),
        by: "S-consider-by",
        date: "2026-11-12",
        authorization: "Agreed after discussion (prose stays)",
      },
    ];
    const [out] = redactSnapshot(base).sets[0]!.proposals;
    expect(out?.statusHistory[0]).toMatchObject({ consensus: true, boundRev: 2, by: ANONYMOUS });
    expect(out?.considerationHistory[0]).toEqual({
      id: "9",
      action: "agree",
      boundRev: 2,
      wording: w(2),
      fromRev: 1,
      fromWording: w(1),
      by: ANONYMOUS,
      date: "2026-11-12",
      authorization: "Agreed after discussion (prose stays)",
    });
    for (const name of NAMES) expect(JSON.stringify(out), name).not.toContain(name);
  });
});

/** An edition with the metadata and base texts that can carry the frozen appendix of cut items. */
const edition2 = (): EditionDoc =>
  ({
    ...edition(),
    v: 2,
    publishedAt: "2026-11-15T00:00:00Z",
    organization: "Org",
    committee: "Bylaws",
    cycle: "2027",
    documents: [{ id: "bylaws", sha: "x", title: "Bylaws" }],
    baseTexts: {},
  }) as EditionDoc;

describe("redactSnapshot, placement votes and corrections", () => {
  const sentinel = () => {
    const s = snapshot();
    const p = s.sets[0]!.proposals[0]!;
    p.statusHistory[0]!.corrections = [
      {
        id: "9",
        tally: { yes: 8, no: 3, abstain: 1 },
        roll: [{ member: "S-voter", vote: "yes" }],
        reason: "Michigan miscopied",
        source: "Ballot 11 minutes",
        by: "S-recorder",
        date: "2026-11-14",
        recordedAt: "2026-11-15T00:00:00Z",
      },
    ];
    p.placementHistory = [
      {
        id: "8",
        decision: "5",
        question: "Remove #C from the report",
        placement: "cut",
        carried: true,
        boundRev: 1,
        date: "2026-11-13",
        by: "S-recorder",
        note: "Time (prose stays)",
        ballot: "Ballot 12",
        tally: { yes: 7, no: 2, abstain: 0 },
        roll: [{ member: "S-voter", vote: "yes" }],
        corrections: [
          {
            id: "10",
            tally: { yes: 6, no: 3, abstain: 0 },
            roll: [{ member: "S-voter", vote: "no" }],
            reason: "Roll miscopied",
            source: "Ballot 12 minutes",
            by: "S-recorder",
            date: "2026-11-14",
            recordedAt: "2026-11-15T00:00:00Z",
          },
        ],
      },
    ];
    return s;
  };
  it("keeps the question, outcome, counts, reason and source, and drops every recorder and every roll", () => {
    const s = sentinel();
    const text = JSON.stringify(redactSnapshot(s));
    expect(text).not.toContain("S-recorder");
    expect(text).not.toContain("S-voter");
    const [out] = redactSnapshot(s).sets[0]!.proposals;
    expect(out!.placementHistory![0]).toMatchObject({
      id: "8",
      decision: "5",
      question: "Remove #C from the report",
      carried: true,
      placement: "cut",
      boundRev: 1,
      note: "Time (prose stays)",
      ballot: "Ballot 12",
      tally: { yes: 7, no: 2, abstain: 0 },
      by: ANONYMOUS,
    });
    expect(out!.placementHistory![0]).not.toHaveProperty("roll");
    expect(out!.placementHistory![0]!.corrections![0]).toMatchObject({
      tally: { yes: 6, no: 3, abstain: 0 },
      reason: "Roll miscopied",
      by: ANONYMOUS,
    });
    expect(out!.statusHistory[0]!.corrections![0]).toEqual({
      id: "9",
      tally: { yes: 8, no: 3, abstain: 1 },
      reason: "Michigan miscopied",
      source: "Ballot 11 minutes",
      by: ANONYMOUS,
      date: "2026-11-14",
      recordedAt: "2026-11-15T00:00:00Z",
    });
  });
  it("drops a field it does not list from a placement vote or a correction", () => {
    const s = sentinel();
    const p = s.sets[0]!.proposals[0]!;
    Object.assign(p.placementHistory![0]!, { sneaky: "S-recorder" });
    Object.assign(p.statusHistory[0]!.corrections![0]!, { sneaky: "S-recorder" });
    const text = JSON.stringify(redactSnapshot(s));
    expect(text).not.toContain("sneaky");
    const e = edition2();
    e.proposals[0]!.placementHistory = p.placementHistory;
    e.proposals[0]!.statusHistory[0]!.corrections = p.statusHistory[0]!.corrections;
    e.cut = [
      {
        id: "C",
        title: "Cut",
        number: 3,
        statusLabel: "Recommended",
        decision: { ...p.statusHistory[0]!, sneaky: "S-recorder" } as StatusEntry,
        vote: p.placementHistory![0]!,
      },
    ];
    expect(JSON.stringify(redactEdition(e))).not.toContain("sneaky");
  });
  it("keeps a roll-only vote's count once the roll goes, and prints no name or roll from a redacted edition", async () => {
    const { editionOutput } = await import("./editionOutput");
    const e = edition2();
    const p = e.proposals[0]!;
    Object.assign(p.statusHistory[0]!, {
      tally: undefined,
      roll: [
        { member: "S-voter", vote: "yes" },
        { member: "S-other", vote: "no" },
      ],
    });
    p.statusHistory[0]!.corrections = sentinel().sets[0]!.proposals[0]!.statusHistory[0]!.corrections;
    p.placementHistory = [{ ...sentinel().sets[0]!.proposals[0]!.placementHistory![0]!, tally: undefined }];
    const out = redactEdition(e);
    expect(out.proposals[0]!.statusHistory[0]!.tally).toEqual({ yes: 1, no: 1, abstain: 0 });
    expect(out.proposals[0]!.placementHistory![0]!.tally).toEqual({ yes: 1, no: 0, abstain: 0 });
    const report = editionOutput(out, "report", false);
    for (const hidden of ["S-voter", "S-other", "S-recorder", "Roll call"]) expect(report).not.toContain(hidden);
  });
  it("redacts them in a frozen edition too", () => {
    const e = edition2();
    const p = e.proposals[0]!;
    p.statusHistory[0]!.corrections = sentinel().sets[0]!.proposals[0]!.statusHistory[0]!.corrections;
    p.placementHistory = sentinel().sets[0]!.proposals[0]!.placementHistory;
    const recommended: StatusEntry = {
      id: "5",
      status: "recommended",
      by: "S-recorder",
      roll: [{ member: "S-voter", vote: "yes" }],
      tally: { yes: 7, no: 2, abstain: 0 },
      corrections: sentinel().sets[0]!.proposals[0]!.statusHistory[0]!.corrections,
    };
    e.cut = [
      {
        id: "C",
        title: "Cut",
        number: 3,
        statusLabel: "Recommended",
        decision: recommended,
        vote: sentinel().sets[0]!.proposals[0]!.placementHistory![0]!,
        amendments: [{ id: "C.1", title: "Amend" }],
      },
    ];
    const out = redactEdition(e);
    const text = JSON.stringify(out);
    expect(text).not.toContain("S-recorder");
    expect(text).not.toContain("S-voter");
    expect(out.proposals[0]!.placementHistory![0]).toMatchObject({ placement: "cut", carried: true, by: ANONYMOUS });
    expect(out.cut).toEqual([
      {
        id: "C",
        title: "Cut",
        number: 3,
        statusLabel: "Recommended",
        amendments: [{ id: "C.1", title: "Amend" }],
        decision: expect.objectContaining({ id: "5", tally: { yes: 7, no: 2, abstain: 0 }, by: ANONYMOUS }),
        vote: expect.objectContaining({ placement: "cut", carried: true, by: ANONYMOUS }),
      },
    ]);
    expect(out.proposals[0]!.statusHistory[0]!.corrections![0]).toMatchObject({ reason: "Michigan miscopied", by: ANONYMOUS });
  });
});

describe("redactSnapshot, accepted report rationales", () => {
  const accepted = () => [
    {
      id: "3",
      heading: "Justification",
      text: "Accepted (prose stays).",
      decision: "5",
      revision: 1,
      acceptedBy: "S-acceptor",
      acceptedAt: "2026-11-18T10:00:00Z",
    },
  ];
  it("keeps the text, heading, decision, revision and time, and drops the acceptor's name", () => {
    const s = snapshot();
    s.sets[0]!.proposals[0]!.rationales = accepted();
    const out = redactSnapshot(s);
    expect(JSON.stringify(out)).not.toContain("S-acceptor");
    expect(out.sets[0]!.proposals[0]!.rationales).toEqual([{ ...accepted()[0], acceptedBy: ANONYMOUS }]);
  });
  it("drops a field it does not list, and redacts a frozen edition's rationales too", () => {
    const s = snapshot();
    s.sets[0]!.proposals[0]!.rationales = [Object.assign(accepted()[0]!, { submittedBy: "S-submitter" })];
    expect(JSON.stringify(redactSnapshot(s))).not.toContain("S-submitter");
    const e = edition();
    e.proposals[0]!.rationales = [Object.assign(accepted()[0]!, { submittedBy: "S-submitter" })];
    const text = JSON.stringify(redactEdition(e));
    expect(text).not.toContain("S-submitter");
    expect(text).not.toContain("S-acceptor");
    expect(redactEdition(e).proposals[0]!.rationales![0]).toMatchObject({ text: "Accepted (prose stays).", acceptedBy: ANONYMOUS });
  });
});

describe("redactEdition", () => {
  it("leaves no name anywhere in a frozen edition", () => {
    const text = JSON.stringify(redactEdition(edition()));
    for (const name of NAMES) expect(text, name).not.toContain(name);
  });
  it("keeps the frozen record: package, composite decision, documents, notes, tally", () => {
    const e = redactEdition(edition());
    expect(e).toMatchObject({
      v: 2,
      set: "birthday-party",
      slug: "draft-1",
      name: "Draft 1",
      designation: "draft",
      date: "2026-11-15",
      publishedBy: ANONYMOUS,
      notes: "Notes (prose stays)",
      package: ["A"],
      composite: { included: false, reason: "Conflicting recommendations" },
      documents: [{ id: "bylaws", sha: "x" }],
    });
    expect(e.proposals[0]?.statusHistory[0]).toMatchObject({ by: ANONYMOUS, tally: { yes: 1, no: 0, abstain: 0 } });
    expect(e.proposals[0]?.statusHistory[0]?.roll).toBeUndefined();
    expect(e.proposals[0]?.minorityReport).toEqual({
      for: "B",
      declaredBy: ANONYMOUS,
      declaredAt: "2026-11-20T00:00:00Z",
      signers: [{ name: ANONYMOUS, note: "Frozen note (prose stays)" }],
    });
  });
  it("keeps the closing lists and the meeting, field by field", () => {
    const item = { id: "D", title: "Declined", statusLabel: "Not recommended", date: "2026-11-14" };
    const held = { id: "H", title: "Held", statusLabel: "Discussing", to: "2027-01-01" };
    const meeting = { name: "Convention", date: "2027-02-01" };
    const extra = { by: "S-recorder", note: "S-note" };
    const e = redactEdition({
      ...edition(),
      declined: [{ ...item, ...extra }],
      held: [{ ...held, ...extra }],
      meeting: { ...meeting, ...extra },
    } as EditionDoc & EditionExtras);
    expect(e).toMatchObject({ declined: [item], held: [held], meeting });
    expect(JSON.stringify(e)).not.toMatch(/S-recorder|S-note/);
    for (const key of ["declined", "held", "meeting"]) expect(redactEdition(edition())).not.toHaveProperty(key);
  });
  it("hides a field it does not know about", () => {
    const e = { ...edition(), approvedBy: "S-edition-by" };
    expect(JSON.stringify(redactEdition(e))).not.toContain("approvedBy");
  });
});

it("keeps which proposals were decided together: numbers, no names", () => {
  const together = { group: "7", with: ["B", "C"] };
  const p = proposal({ statusHistory: [{ id: "7", status: "recommended", by: "S-status-by", together }] });
  const snap = {
    minorityReport: { allowed: true },
    sets: [{ id: "x", config: { documents: [], statuses: [] }, documents: [], editions: [], proposals: [p] }],
  } as unknown as Snapshot;
  const [entry] = redactSnapshot(snap).sets[0]!.proposals[0]!.statusHistory;
  expect(entry).toEqual({ id: "7", status: "recommended", by: ANONYMOUS, together });
});
