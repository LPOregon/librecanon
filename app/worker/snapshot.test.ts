// assembleSnapshot (SPEC §7): the Snapshot built from a real local D1.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { retypable } from "../core/edit/draft";
import { editsOf } from "../core/merge/difflib";
import { splitlines } from "../core/merge/merge";
import type { D1 } from "./d1";
import { sha256Hex } from "../core/hash";
import { addComment, addProposal, addRationale, addSet, addStatusEvent, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const NOW = "2026-11-17T08:00:00Z";
const snap = () => assembleSnapshot(t.db, { now: () => NOW });
const BASE = "# Bylaws\n\n## Article I\n\nThe name is A.\nThe seat is B.\n\n## Article II\n\nThe term is one year.\n";
const withSet = async () => {
  await addSet(t.db);
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
};

describe("an instance", () => {
  it("with nothing in it is private, revision 1, and has no sets", async () => {
    expect(await snap()).toEqual({
      v: 2,
      revision: 1,
      generatedAt: NOW,
      visibility: "private",
      minorityReport: { allowed: true, minSigners: 1 },
      easterEggs: true,
      sets: [],
    });
  });

  it("carries its settings and bumped data_version", async () => {
    await t.db
      .prepare("UPDATE instance_settings SET visibility = 'public', easter_eggs = 0, data_version = 7, minority_report_json = ?")
      .bind(JSON.stringify({ allowed: false, minSigners: 4, basis: "Art. 11" }))
      .run();
    const s = await snap();
    expect(s).toMatchObject({
      revision: 7,
      visibility: "public",
      easterEggs: false,
      minorityReport: { allowed: false, minSigners: 4, basis: "Art. 11" },
    });
  });

  it("reads everything in one transaction, so a write cannot tear it", async () => {
    await withSet();
    let batches = 0;
    let loose = 0;
    const counting: D1 = {
      prepare: (sql) => {
        const st = t.db.prepare(sql);
        for (const m of ["first", "all", "run"] as const) {
          const real = st[m].bind(st) as (...a: never[]) => Promise<unknown>;
          (st as unknown as Record<string, unknown>)[m] = (...a: never[]) => (loose++, real(...a));
        }
        return st;
      },
      batch: (s) => (batches++, t.db.batch(s)),
    };
    await assembleSnapshot(counting, { now: () => NOW });
    expect({ batches, loose }).toEqual({ batches: 1, loose: 0 });
  });
});

describe("a set", () => {
  it("passes its config through and lists each document's adopted text with its hash", async () => {
    await addSet(t.db, "birthday-party", { name: "TBP Bylaws" });
    await setDocument(t.db, "birthday-party", "bylaws", BASE);
    const { sets } = await snap();
    expect(sets).toHaveLength(1);
    expect(sets[0]?.config).toMatchObject({ v: 2, id: "birthday-party", name: "TBP Bylaws" });
    expect(sets[0]?.documents).toEqual([{ id: "bylaws", base: { sha: await sha256Hex(BASE), text: BASE } }]);
  });
});

describe("a proposal", () => {
  const edited = BASE.replace("The seat is B.", "The seat is C.\nThe seal is D.");

  it("shows its current revision as line edits against the adopted text", async () => {
    await withSet();
    await addProposal(t.db, {
      id: "A",
      number: 1,
      changes: { bylaws: edited },
      title: "Move the seat",
      author: "Pat Member",
      sections: [{ heading: "Justification", text: "Because." }],
      alternatives: ["B"],
      condition: "If funded",
      origin: "2024 report",
      reportNumber: "7",
      blanks: { fee: { label: "Fee", candidates: ["$5", "$10"] } },
    });
    const [p] = (await snap()).sets[0]?.proposals ?? [];
    expect(p).toMatchObject({
      id: "A",
      number: 1,
      title: "Move the seat",
      author: "Pat Member",
      cycle: "2027",
      status: "proposed",
      state: "open",
      revision: 1,
      depth: 0,
      locked: false,
      alternatives: ["B"],
      condition: "If funded",
      origin: "2024 report",
      reportNumber: "7",
      blanks: { fee: { label: "Fee", candidates: ["$5", "$10"] } },
      body: [{ heading: "Justification", text: "Because." }],
      comments: [],
      statusHistory: [],
      considerationHistory: [],
    });
    expect(p?.edits).toEqual({ bylaws: editsOf(splitlines(BASE), splitlines(edited)) });
    expect(p?.behind).toBeUndefined();
    expect(p?.parentId).toBeUndefined();
  });

  it("carries the declaration with its declarer, date and the people who signed in the app, in order, and nothing on an undeclared proposal", async () => {
    await withSet();
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: edited } });
    await addProposal(t.db, {
      id: "A",
      number: 1,
      changes: { bylaws: edited },
      minorityReport: {
        for: "B",
        declaredBy: "Dee Declarer",
        declaredAt: "2026-11-20T00:00:00Z",
        signers: [{ name: "Dee Declarer" }, { name: "Sam Signer", note: "Except the second paragraph" }],
      },
    });
    const s = await snap();
    const [a, b] = s.sets[0]?.proposals ?? [];
    expect(a?.minorityReport).toEqual({
      for: "B",
      declaredBy: "Dee Declarer",
      declaredAt: "2026-11-20T00:00:00Z",
      signers: [{ name: "Dee Declarer" }, { name: "Sam Signer", note: "Except the second paragraph" }],
    });
    expect(b?.minorityReport).toBeUndefined();
    expect(JSON.stringify(s)).not.toContain("d".repeat(64));
  });

  it("an import's declaration has no declarer and no signers", async () => {
    await withSet();
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: edited } });
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited }, minorityReport: { for: "B" } });
    expect((await snap()).sets[0]?.proposals.find((p) => p.id === "A")?.minorityReport).toEqual({
      for: "B",
      declaredAt: "2026-11-16T00:00:00Z",
      signers: [],
    });
  });

  it("lists two people of the same name who both signed in the app as two signers", async () => {
    await withSet();
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: edited } });
    await addProposal(t.db, {
      id: "A",
      number: 1,
      changes: { bylaws: edited },
      minorityReport: { for: "B", signers: [{ name: "Pat Smith" }, { name: "Pat Smith" }] },
    });
    expect((await snap()).sets[0]?.proposals.find((p) => p.id === "A")?.minorityReport?.signers).toEqual([
      { name: "Pat Smith" },
      { name: "Pat Smith" },
    ]);
  });

  it("leaves out documents it does not change", async () => {
    await withSet();
    await setDocument(t.db, "birthday-party", "rules", "# Rules\n\nOne.\n");
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    expect(Object.keys((await snap()).sets[0]?.proposals[0]?.edits ?? {})).toEqual(["bylaws"]);
  });

  it("uses only its newest revision", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited }, title: "First" });
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: BASE.replace("one year", "two years") }, title: "Second" });
    const [p] = (await snap()).sets[0]?.proposals ?? [];
    expect(p).toMatchObject({ title: "Second", revision: 2 });
    expect(p?.edits).toEqual({ bylaws: editsOf(splitlines(BASE), splitlines(BASE.replace("one year", "two years"))) });
  });

  it("keeps a document whose id is __proto__ as an ordinary key", async () => {
    await addSet(t.db);
    await setDocument(t.db, "birthday-party", "__proto__", "# P\n\nOne.\n");
    await addProposal(t.db, { id: "A", number: 1, changes: Object.fromEntries([["__proto__", "# P\n\nTwo.\n"]]) });
    const { edits } = (await snap()).sets[0]!.proposals[0]!;
    expect(Object.keys(edits)).toEqual(["__proto__"]);
    expect(JSON.parse(JSON.stringify(edits)).__proto__).toBeDefined();
  });

  it("orders proposals by number", async () => {
    await withSet();
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: edited } });
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    expect((await snap()).sets[0]?.proposals.map((p) => p.id)).toEqual(["A", "B"]);
  });

  it.each([
    ["withdrawn", { state: "withdrawn" }],
    ["closed", { state: "closed" }],
    ["closed, folded", { state: "closed", folded: true }],
  ])("projects the stored state as %s", async (label, expected) => {
    await withSet();
    const stored = label === "withdrawn" ? "withdrawn" : label === "closed" ? "cycle-closed" : "folded";
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited }, state: stored });
    expect((await snap()).sets[0]?.proposals[0]).toMatchObject(expected);
  });

  it("is locked once under consideration or decided", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited }, lock: "considering" });
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: edited }, lock: "decided" });
    await addProposal(t.db, { id: "C", number: 3, changes: { bylaws: edited } });
    expect((await snap()).sets[0]?.proposals.map((p) => p.locked)).toEqual([true, true, false]);
  });

  it("lists comments oldest first, quote only when there is one", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    await addComment(t.db, { proposal: "A", by: "Lee", body: "Second", at: "2026-11-16T02:00:00Z" });
    await addComment(t.db, { proposal: "A", by: "Pat", body: "First", quote: "The seat\nis B.", at: "2026-11-16T01:00:00Z" });
    expect((await snap()).sets[0]?.proposals[0]?.comments).toEqual([
      { id: expect.any(Number), by: "Pat", createdAt: "2026-11-16T01:00:00Z", quote: "The seat\nis B.", body: "First" },
      { id: expect.any(Number), by: "Lee", createdAt: "2026-11-16T02:00:00Z", body: "Second" },
    ]);
  });

  it("keeps formal consideration and state changes out of the status history", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    await addStatusEvent(t.db, { proposal: "A", status: "discussing", date: "2026-11-10" });
    await addStatusEvent(t.db, { proposal: "A", status: "discussing", kind: "consider", boundRev: 1, by: "Chair", date: "2026-11-11" });
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "discussing",
      kind: "return_to_drafting",
      boundRev: 1,
      note: "By consent",
      by: "Chair",
      date: "2026-11-12",
    });
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "discussing",
      kind: "withdraw",
      by: "Pat Member",
      date: "2026-11-13",
      note: "Superseded",
    });
    await addStatusEvent(t.db, { proposal: "A", status: "discussing", kind: "restore", by: "Pat Member", date: "2026-11-14" });
    const [p] = (await snap()).sets[0]?.proposals ?? [];
    expect(p?.statusHistory).toEqual([{ id: expect.any(String), status: "discussing", by: "Chair Person", date: "2026-11-10" }]);
    expect(p?.considerationHistory).toEqual([
      {
        id: expect.any(String),
        action: "begin",
        boundRev: 1,
        wording: expect.objectContaining({ boundRev: 1, edits: "current" }),
        by: "Chair",
        date: "2026-11-11",
      },
      {
        id: expect.any(String),
        action: "release",
        boundRev: 1,
        wording: expect.objectContaining({ boundRev: 1, edits: "current" }),
        by: "Chair",
        date: "2026-11-12",
        authorization: "By consent",
      },
    ]);
    expect(p?.stateHistory).toEqual([
      { id: expect.stringMatching(/^\d+$/), event: "withdraw", by: "Pat Member", date: "2026-11-13", note: "Superseded" },
      { id: expect.stringMatching(/^\d+$/), event: "restore", by: "Pat Member", date: "2026-11-14" },
    ]);
  });

  it("shows the note on a consideration that reopened a decision above it", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "discussing",
      kind: "consider",
      boundRev: 1,
      note: "Agreed to take it up",
      by: "Chair",
      date: "2026-11-11",
    });
    const [p] = (await snap()).sets[0]?.proposals ?? [];
    expect(p?.considerationHistory).toEqual([expect.objectContaining({ action: "begin", authorization: "Agreed to take it up" })]);
  });

  it("lists agreed wording with the revision it replaced, keeps both wordings after a later change, and leaves it out of the state history", async () => {
    await withSet();
    const TWO = BASE.replace("one year", "two years");
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    await addStatusEvent(t.db, { proposal: "A", status: "discussing", kind: "consider", boundRev: 1, by: "Chair", date: "2026-11-11" });
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: TWO } });
    await t.db.prepare("UPDATE proposal_revisions SET reason = 'agree' WHERE proposal_id = 'A' AND rev = 2").run();
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "discussing",
      kind: "agree",
      boundRev: 2,
      fromRev: 1,
      by: "Chair",
      date: "2026-11-12",
      note: "Agreed in the meeting",
    });
    await addStatusEvent(t.db, { proposal: "A", status: "recommended", boundRev: 2, by: "Chair", date: "2026-11-13", consensus: true });
    // A later edit moves the current revision on: both wordings must still resolve.
    await addProposal(t.db, { id: "A", number: 1, rev: 3, changes: { bylaws: TWO.replace("The name is A.", "The name is Z.") } });
    const [p] = (await snap()).sets[0]?.proposals ?? [];
    expect(p?.considerationHistory.map((e) => [e.action, e.boundRev, e.fromRev])).toEqual([
      ["begin", 1, undefined],
      ["agree", 2, 1],
    ]);
    const agreed = p?.considerationHistory[1];
    expect(agreed).toMatchObject({ by: "Chair", date: "2026-11-12", authorization: "Agreed in the meeting" });
    expect(agreed?.wording?.edits).not.toBeNull();
    expect(agreed?.fromWording?.edits).not.toBeNull();
    expect(typeof agreed?.fromWording?.edits).toBe("object");
    expect(p?.statusHistory[0]).toMatchObject({ status: "recommended", consensus: true, boundRev: 2 });
    expect(p?.stateHistory).toEqual([]);
  });

  it("revisedAt moves on agreed wording, as it does on an edit", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    expect((await snap()).sets[0]?.proposals[0]?.revisedAt).toBeUndefined();
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: BASE.replace("one year", "two years") } });
    await t.db.prepare("UPDATE proposal_revisions SET reason = 'agree' WHERE proposal_id = 'A' AND rev = 2").run();
    expect((await snap()).sets[0]?.proposals[0]?.revisedAt).toBe("2026-11-16T00:00:02Z");
  });

  it("status entries carry their event id", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    await addStatusEvent(t.db, { proposal: "A", status: "discussing" });
    const row = await t.db.prepare("SELECT id FROM status_events WHERE proposal_id = 'A'").first<{ id: number }>();
    expect((await snap()).sets[0]?.proposals[0]?.statusHistory[0]?.id).toBe(String(row?.id));
  });

  it("revisedAt is the newest edit or fold, never a rebase", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
    expect((await snap()).sets[0]?.proposals[0]?.revisedAt).toBeUndefined();
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: BASE.replace("one year", "two years") } });
    await addProposal(t.db, { id: "A", number: 1, rev: 3, changes: { bylaws: BASE.replace("one year", "two years") } });
    await t.db.prepare("UPDATE proposal_revisions SET reason = 'rebase' WHERE proposal_id = 'A' AND rev = 3").run();
    expect((await snap()).sets[0]?.proposals[0]?.revisedAt).toBe("2026-11-16T00:00:02Z");
  });

  it("restatedAt is the latest Update since the wording last changed, and goes when the wording changes again", async () => {
    await withSet();
    const two = { bylaws: BASE.replace("one year", "two years") };
    const add = async (rev: number, changes: Record<string, string>, reason = "edit") => {
      await addProposal(t.db, { id: "A", number: 1, rev, changes, baseShas: { bylaws: `base-${reason === "rebase" ? rev : 0}` } });
      await t.db.prepare("UPDATE proposal_revisions SET reason = ? WHERE proposal_id = 'A' AND rev = ?").bind(reason, rev).run();
    };
    const restated = async () => (await snap()).sets[0]?.proposals[0]?.restatedAt;
    await addProposal(t.db, { id: "A", number: 1, changes: two });
    expect(await restated()).toBeUndefined();
    await add(2, two, "rebase");
    expect(await restated()).toBe("2026-11-16T00:00:02Z");
    await add(3, two, "rebase");
    expect(await restated()).toBe("2026-11-16T00:00:03Z");
    await add(4, { bylaws: BASE.replace("one year", "three years") });
    expect(await restated()).toBeUndefined();
  });

  describe("rewordedAt", () => {
    const TWO = BASE.replace("one year", "two years");
    const at = (rev: number) => `2026-11-16T00:00:${String(rev).padStart(2, "0")}Z`;
    type Over = { sections?: Array<{ heading: string; text: string }>; title?: string; condition?: string; alternatives?: string[] };
    const add = async (
      rev: number,
      text: string,
      reason = "edit",
      over: Over = {},
      blanks?: Parameters<typeof addProposal>[1]["blanks"],
    ) => {
      const baseShas = reason === "rebase" ? { bylaws: "a-newer-text" } : undefined;
      await addProposal(t.db, { id: "A", number: 1, rev, changes: { bylaws: text }, baseShas, blanks, ...over });
      await t.db.prepare("UPDATE proposal_revisions SET reason = ? WHERE proposal_id = 'A' AND rev = ?").bind(reason, rev).run();
    };
    const proposal = async () => (await snap()).sets[0]!.proposals[0]!;

    it("is absent after filing, and set by an edit, a fold and agreed wording, changed back included", async () => {
      await withSet();
      await add(1, edited, "create");
      expect(await proposal()).not.toHaveProperty("rewordedAt");
      await add(2, TWO);
      expect((await proposal()).rewordedAt).toBe(at(2));
      await add(3, edited); // back to the words it was filed with
      expect((await proposal()).rewordedAt).toBe(at(3));
      await add(4, TWO, "fold");
      expect((await proposal()).rewordedAt).toBe(at(4));
      await add(5, edited, "agree");
      expect((await proposal()).rewordedAt).toBe(at(5));
      await add(6, edited, "edit", {}, { n: { label: "Number", candidates: ["1"] } }); // a blank's choices are wording
      expect((await proposal()).rewordedAt).toBe(at(6));
    });

    it("is not moved by new reasons, a new title, a new Depends on line, competing versions or an Update", async () => {
      await withSet();
      await add(1, edited, "create");
      await add(2, TWO);
      await add(3, TWO, "edit", { sections: [{ heading: "Justification", text: "Other reasons." }] });
      await add(4, TWO, "title", { title: "Another title" });
      await add(5, TWO, "condition", { condition: "Only if #B is adopted." });
      await add(6, TWO, "relate", { alternatives: ["B"] });
      await add(7, TWO, "rebase");
      const p = await proposal();
      expect(p.rewordedAt).toBe(at(2));
      expect(p.restatedAt).toBe(at(7));
    });

    it("says nothing of wording changed before filing (SPEC §20)", async () => {
      await withSet();
      await add(1, edited, "create");
      await add(2, TWO);
      await t.db.prepare("UPDATE proposals SET filed_rev = 2 WHERE id = 'A'").run();
      expect(await proposal()).not.toHaveProperty("rewordedAt");
      await add(3, edited);
      expect((await proposal()).rewordedAt).toBe(at(3));
    });
  });

  describe("bound wording", () => {
    const TWO = BASE.replace("one year", "two years");
    const decide = (proposal: string, boundRev: number | null, kind = "status") =>
      addStatusEvent(t.db, { proposal, status: "recommended", kind, boundRev, date: "2026-11-10" });
    const first = async () => (await snap()).sets[0]!;

    it('is "current" for a binding to the current revision', async () => {
      await withSet();
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
      await decide("A", 1);
      const set = await first();
      expect(set.proposals[0]?.statusHistory[0]?.wording).toEqual({
        boundRev: 1,
        baseShas: { bylaws: await sha256Hex(BASE) },
        blanks: {},
        edits: "current",
      });
      expect(set.baseTexts).toBeUndefined();
    });

    it("carries its own edits for an earlier revision", async () => {
      await withSet();
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
      await decide("A", 1);
      await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: TWO } });
      const set = await first();
      expect(set.proposals[0]?.statusHistory[0]?.wording?.edits).toEqual({
        bylaws: { baseSha: await sha256Hex(BASE), edits: editsOf(splitlines(BASE), splitlines(edited)) },
      });
      expect(set.baseTexts).toBeUndefined();
    });

    it("puts an earlier adopted base into baseTexts", async () => {
      await withSet();
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
      await decide("A", 1);
      const newer = BASE + "\nA new line.\n";
      await setDocument(t.db, "birthday-party", "bylaws", newer);
      const set = await first();
      const sha = await sha256Hex(BASE);
      expect(set.proposals[0]?.statusHistory[0]?.wording?.edits).toMatchObject({ bylaws: { baseSha: sha } });
      expect(set.baseTexts).toEqual({ [sha]: BASE });
    });

    it("is against the parent revision for an amendment", async () => {
      await withSet();
      await addProposal(t.db, { id: "P", number: 1, changes: { bylaws: edited } });
      await addProposal(t.db, { id: "B", number: 2, parent: "P", changes: { bylaws: edited.replace("The seal is D.", "The seal is E.") } });
      await decide("B", 1);
      await addProposal(t.db, { id: "P", number: 1, rev: 2, changes: { bylaws: TWO } });
      const set = await first();
      const b = set.proposals.find((p) => p.id === "B");
      const sha = await sha256Hex(edited);
      expect(b?.statusHistory[0]?.wording?.edits).toMatchObject({ bylaws: { baseSha: sha } });
      expect(set.baseTexts?.[sha]).toBe(edited);
    });

    it("is explicit for an amendment even at its current revision, and shows only its own change", async () => {
      await withSet();
      await addProposal(t.db, { id: "P", number: 1, changes: { bylaws: edited } });
      const own = edited.replace("The seal is D.", "The seal is E.");
      await addProposal(t.db, { id: "B", number: 2, parent: "P", changes: { bylaws: own } });
      await decide("B", 1);
      const set = await first();
      const sha = await sha256Hex(edited);
      const w = set.proposals.find((p) => p.id === "B")?.statusHistory[0]?.wording;
      expect(w?.edits).toEqual({ bylaws: { baseSha: sha, edits: editsOf(splitlines(edited), splitlines(own)) } });
      expect(set.baseTexts?.[sha]).toBe(edited);
    });

    it('is not "current" when the proposal is behind', async () => {
      await withSet();
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
      await decide("A", 1);
      await setDocument(t.db, "birthday-party", "bylaws", BASE + "\nA new line.\n");
      const w = (await first()).proposals[0]?.statusHistory[0]?.wording;
      expect(typeof w?.edits).toBe("object");
      expect(w?.edits).not.toBeNull();
    });

    it("has null edits when the base text cannot be found", async () => {
      await withSet();
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited }, baseShas: { bylaws: "0".repeat(64) } });
      await decide("A", 1);
      expect((await first()).proposals[0]?.statusHistory[0]?.wording).toEqual({
        boundRev: 1,
        baseShas: { bylaws: "0".repeat(64) },
        blanks: {},
        edits: null,
      });
    });

    it("is carried by consideration entries", async () => {
      await withSet();
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
      await decide("A", 1, "consider");
      await addStatusEvent(t.db, { proposal: "A", status: "discussing", kind: "return_to_drafting", boundRev: 1, note: "By consent" });
      const h = (await first()).proposals[0]?.considerationHistory;
      expect(h?.map((e) => [e.wording?.boundRev, e.wording?.edits])).toEqual([
        [1, "current"],
        [1, "current"],
      ]);
    });

    it("has the bound revision's blanks, not the current ones", async () => {
      await withSet();
      await addProposal(t.db, {
        id: "A",
        number: 1,
        changes: { bylaws: edited },
        blanks: { amt: { label: "Amount", candidates: ["$5"] } },
      });
      await decide("A", 1);
      await addProposal(t.db, {
        id: "A",
        number: 1,
        rev: 2,
        changes: { bylaws: TWO },
        blanks: { amt: { label: "Amount", candidates: ["$9"] } },
      });
      expect((await first()).proposals[0]?.statusHistory[0]?.wording?.blanks).toEqual({ amt: { label: "Amount", candidates: ["$5"] } });
    });

    it("is absent for an unbound entry", async () => {
      await withSet();
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited } });
      await decide("A", null);
      expect((await first()).proposals[0]?.statusHistory[0]).not.toHaveProperty("wording");
    });
  });

  it("serves placement votes and corrections with the events they name, and keeps them out of the status and state histories", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited }, status: "recommended", lock: "decided" });
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "recommended",
      boundRev: 1,
      by: "Chair",
      date: "2026-11-12",
      tally: { yes: 9, no: 2, abstain: 1 },
    });
    const rec = (await t.db.prepare("SELECT MAX(id) AS id FROM status_events").first<{ id: number }>())!.id;
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "recommended",
      kind: "placement",
      boundRev: 1,
      target: rec,
      placement: "cut",
      carried: true,
      question: "Remove #1 from the report?",
      by: "Chair",
      date: "2026-11-13",
      ballot: "Ballot 11",
      tally: { yes: 7, no: 2, abstain: 0 },
      roll: [{ member: "Pat", vote: "yes" }],
    });
    const vote = rec + 1;
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "recommended",
      kind: "correction",
      target: rec,
      by: "Chair",
      date: "2026-11-14",
      note: "Miscopied",
      ballot: "Minutes p. 2",
      tally: { yes: 8, no: 3, abstain: 1 },
    });
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "recommended",
      kind: "correction",
      target: vote,
      by: "Chair",
      date: "2026-11-14",
      note: "Roll miscopied",
      ballot: "Ballot 11 sheet",
      tally: { yes: 6, no: 3, abstain: 0 },
    });
    const p = (await snap()).sets[0]!.proposals[0]!;
    expect(p.statusHistory).toEqual([
      expect.objectContaining({
        id: String(rec),
        tally: { yes: 9, no: 2, abstain: 1 },
        corrections: [
          {
            id: String(rec + 2),
            tally: { yes: 8, no: 3, abstain: 1 },
            reason: "Miscopied",
            source: "Minutes p. 2",
            by: "Chair",
            date: "2026-11-14",
            recordedAt: expect.any(String),
          },
        ],
      }),
    ]);
    expect(p.placementHistory).toEqual([
      {
        id: String(vote),
        decision: String(rec),
        question: "Remove #1 from the report?",
        placement: "cut",
        carried: true,
        boundRev: 1,
        date: "2026-11-13",
        by: "Chair",
        ballot: "Ballot 11",
        tally: { yes: 7, no: 2, abstain: 0 },
        roll: [{ member: "Pat", vote: "yes" }],
        corrections: [
          {
            id: String(rec + 3),
            tally: { yes: 6, no: 3, abstain: 0 },
            reason: "Roll miscopied",
            source: "Ballot 11 sheet",
            by: "Chair",
            date: "2026-11-14",
            recordedAt: expect.any(String),
          },
        ],
      },
    ]);
    expect(p.stateHistory).toEqual([]);
    expect(p.considerationHistory).toEqual([]);
  });

  it("serves the current accepted report rationale with its acceptor, never a replaced or pending one or who supplied any", async () => {
    await addSet(t.db, "birthday-party", {
      template: [{ heading: "Justification", role: "rationale", required: true }],
      statuses: [
        { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
        { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true },
      ],
    });
    await setDocument(t.db, "birthday-party", "bylaws", BASE);
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: BASE }, status: "recommended", lock: "decided" });
    await addStatusEvent(t.db, { proposal: "A", status: "recommended", boundRev: 1, tally: { yes: 5, no: 1, abstain: 0 } });
    await addRationale(t.db, {
      proposal: "A",
      decision: 1,
      heading: "Justification",
      text: "SENTINEL-REPLACED",
      by: "SENTINEL-SUBMITTER",
      acceptedBy: "Chris Chair",
    });
    await addRationale(t.db, {
      proposal: "A",
      decision: 1,
      heading: "Justification",
      text: "Accepted words.",
      by: "SENTINEL-SUBMITTER",
      previous: 1,
      acceptedBy: "Chris Chair",
      acceptedAt: "2026-11-18T10:00:00Z",
    });
    await addRationale(t.db, {
      proposal: "A",
      decision: 1,
      heading: "Justification",
      text: "SENTINEL-PENDING",
      by: "SENTINEL-SUBMITTER",
      previous: 2,
    });
    const s = await snap();
    // Only the current acceptance: a replaced one leaves the public record (published editions keep their own copy).
    expect(s.sets[0]!.proposals[0]!.rationales).toEqual([
      {
        id: "2",
        heading: "Justification",
        text: "Accepted words.",
        decision: "1",
        revision: 1,
        acceptedBy: "Chris Chair",
        acceptedAt: "2026-11-18T10:00:00Z",
      },
    ]);
    expect(JSON.stringify(s)).not.toContain("SENTINEL");
    expect(JSON.stringify(s)).not.toContain("a".repeat(64));
  });

  it("drops an acceptance the Report no longer uses: one for a reconsidered decision, or on a declared minority report", async () => {
    await addSet(t.db, "birthday-party", {
      template: [{ heading: "Justification", role: "rationale", required: true }],
      statuses: [
        { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
        { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true },
      ],
    });
    await setDocument(t.db, "birthday-party", "bylaws", BASE);
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: BASE }, status: "recommended", lock: "decided" });
    await addStatusEvent(t.db, { proposal: "A", status: "recommended", boundRev: 1, tally: { yes: 5, no: 1, abstain: 0 } });
    await addRationale(t.db, { proposal: "A", decision: 1, heading: "Justification", text: "Current words.", acceptedBy: "Chris Chair" });
    expect((await snap()).sets[0]!.proposals[0]!.rationales).toHaveLength(1);
    await t.db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, reconsiders_event_id, note, recorder_name, created_at) VALUES ('birthday-party', 'A', 'discussing', 'status', 1, 'Moved', 'x', ?)",
      )
      .bind(NOW)
      .run();
    await t.db.prepare("UPDATE proposals SET status_id = 'discussing', lock_state = 'considering' WHERE id = 'A'").run();
    expect((await snap()).sets[0]!.proposals[0]).not.toHaveProperty("rationales");
  });

  it("leaves rationales out of a proposal with none accepted", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: BASE } });
    expect((await snap()).sets[0]!.proposals[0]).not.toHaveProperty("rationales");
  });

  it("records status events oldest first, with the tally and roll as recorded", async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: edited }, status: "recommended" });
    await addStatusEvent(t.db, { proposal: "A", status: "discussing", by: "Chair", date: "2026-11-10" });
    await addStatusEvent(t.db, {
      proposal: "A",
      status: "recommended",
      by: "Chair",
      date: "2026-11-12",
      note: "9-3-1",
      tally: { yes: 9, no: 3, abstain: 1 },
      roll: [{ member: "Pat", vote: "yes" }],
    });
    expect((await snap()).sets[0]?.proposals[0]).toMatchObject({
      status: "recommended",
      statusHistory: [
        { id: expect.any(String), status: "discussing", by: "Chair", date: "2026-11-10" },
        {
          id: expect.any(String),
          status: "recommended",
          by: "Chair",
          date: "2026-11-12",
          note: "9-3-1",
          tally: { yes: 9, no: 3, abstain: 1 },
          roll: [{ member: "Pat", vote: "yes" }],
        },
      ],
    });
  });
});

describe("a proposal that is behind", () => {
  const lines = splitlines;
  const proposed = BASE.replace("The seat is B.", "The seat is C.");
  const written = async (extra: Parameters<typeof addProposal>[1] extends infer P ? Partial<P> : never = {}) => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: proposed }, ...extra });
  };
  const first = async () => (await snap()).sets[0]?.proposals[0];

  it("is not behind while the adopted text is the one it was written on", async () => {
    await written();
    expect((await first())?.behind).toBeUndefined();
  });

  it("is shown rebased onto new adopted text that changed elsewhere", async () => {
    await written();
    const next = BASE.replace("The term is one year.", "The term is two years.");
    await setDocument(t.db, "birthday-party", "bylaws", next);
    const p = await first();
    expect(p?.behind).toEqual({ onto: "adopted", result: "rebased" });
    expect(p?.edits).toEqual({ bylaws: editsOf(lines(next), lines(next.replace("The seat is B.", "The seat is C."))) });
  });

  it("conflicts, with no edits, when the new adopted text changed the same sentence", async () => {
    await written();
    await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("The seat is B.", "The seat is E."));
    const p = await first();
    // Its last wording stays readable, against the text it was written on (SPEC §5).
    expect(p?.behind).toEqual({
      onto: "adopted",
      result: "conflict",
      written: { bylaws: { base: BASE, edits: editsOf(lines(BASE), lines(proposed)) } },
    });
    expect(p?.edits).toEqual({ bylaws: [] });
  });

  it("is empty, with no edits, when the new adopted text already holds its change", async () => {
    await written();
    await setDocument(t.db, "birthday-party", "bylaws", proposed);
    const p = await first();
    expect(p?.behind).toEqual({ onto: "adopted", result: "empty" });
    expect(p?.edits).toEqual({ bylaws: [] });
  });

  it("conflicts, rather than guessing, when the text it was written on is gone", async () => {
    await written({ baseShas: { bylaws: "f".repeat(64) } });
    const p = await first();
    expect(p?.behind).toEqual({ onto: "adopted", result: "conflict" });
    expect(p?.edits).toEqual({ bylaws: [] });
  });

  it("takes the worst result across its documents and keeps current documents as they are", async () => {
    await withSet();
    const rules = "# Rules\n\nOne.\nTwo.\n\nThree.\n";
    await setDocument(t.db, "birthday-party", "rules", rules);
    await setDocument(t.db, "birthday-party", "extra", "# Extra\n\nX.\n");
    await addProposal(t.db, {
      id: "A",
      number: 1,
      changes: { bylaws: proposed, rules: rules.replace("One.", "Uno."), extra: "# Extra\n\nY.\n" },
    });
    await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("The seat is B.", "The seat is E."));
    const newRules = rules.replace("Three.", "Tres.");
    await setDocument(t.db, "birthday-party", "rules", newRules);
    const p = await first();
    expect(p?.behind).toEqual({
      onto: "adopted",
      result: "conflict",
      written: { bylaws: { base: BASE, edits: editsOf(lines(BASE), lines(proposed)) } },
    });
    expect(p?.edits).toEqual({
      bylaws: [],
      rules: editsOf(lines(newRules), lines(newRules.replace("One.", "Uno."))),
      extra: editsOf(lines("# Extra\n\nX.\n"), lines("# Extra\n\nY.\n")),
    });
  });

  it("sends the wording of every document an amendment in conflict keeps, one its parent already holds included, so it can be updated", async () => {
    await withSet();
    const rules = "# Rules\n\nOne.\nTwo.\n";
    await setDocument(t.db, "birthday-party", "rules", rules);
    const uno = rules.replace("One.", "Uno.");
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: proposed, rules: uno } });
    const child = proposed.replace("The seat is C.", "The seat is D.");
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: child, rules } });
    // The parent's next revision changes the same sentence, and takes its change to the rules back.
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: proposed.replace("The seat is C.", "The seat is E.") } });
    const c = (await snap()).sets[0]!.proposals.find((p) => p.id === "A.a1")!;
    expect(c.behind).toMatchObject({ onto: "A", result: "conflict" });
    expect(c.edits).toEqual({ bylaws: [], rules: [] });
    expect(c.behind?.written).toEqual({
      bylaws: { base: proposed, edits: editsOf(lines(proposed), lines(child)) },
      rules: { base: uno, edits: editsOf(lines(uno), lines(rules)) },
    });
    expect(retypable(c)).toBe(true);
  });

  it("gives an amendment in conflict with its parent the parent text it was written on, and its own edits", async () => {
    await written();
    const child = proposed.replace("The seat is C.", "The seat is D.");
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: child } });
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: proposed.replace("The seat is C.", "The seat is E.") } });
    const [, c] = (await snap()).sets[0]?.proposals ?? [];
    expect(c?.edits).toEqual({ bylaws: [] });
    expect(c?.behind).toEqual({
      onto: "A",
      result: "conflict",
      written: { bylaws: { base: proposed, edits: editsOf(lines(proposed), lines(child)) } },
    });
  });

  it("says what an amendment already in its parent addressed, so Edit can open on it", async () => {
    await written();
    const child = proposed.replace("The term is one year.", "The term is three years.");
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: child } });
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: child } });
    const [, c] = (await snap()).sets[0]?.proposals ?? [];
    expect(c?.behind).toEqual({
      onto: "A",
      result: "empty",
      included: { bylaws: { base: proposed, edits: editsOf(lines(proposed), lines(child)) } },
    });
  });

  it("is, for an amendment, behind its parent's newer revision and rebased onto it", async () => {
    await written();
    const child = proposed.replace("The term is one year.", "The term is three years.");
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: child } });
    const parentNext = proposed.replace("# Bylaws", "# TBP Bylaws");
    await addProposal(t.db, { id: "A", number: 1, rev: 2, changes: { bylaws: parentNext } });
    const [, c] = (await snap()).sets[0]?.proposals ?? [];
    expect(c).toMatchObject({ id: "A.a1", parentId: "A", depth: 1, behind: { onto: "A", result: "rebased" } });
    // Edits are always against the adopted text, so the parent's own change is part of its child's.
    expect(c?.edits).toEqual({
      bylaws: editsOf(lines(BASE), lines(parentNext.replace("The term is one year.", "The term is three years."))),
    });
  });
});

describe("an amendment", () => {
  const lines = splitlines;
  const parentText = BASE.replace("The seat is B.", "The seat is C.");
  const childText = parentText.replace("The term is one year.", "The term is three years.");
  const amended = async () => {
    await withSet();
    await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: parentText } });
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: childText } });
  };

  it("has edits against the adopted text, its parent's changes included", async () => {
    await amended();
    const [a, c] = (await snap()).sets[0]?.proposals ?? [];
    expect(a?.edits).toEqual({ bylaws: editsOf(lines(BASE), lines(parentText)) });
    expect(c?.edits).toEqual({ bylaws: editsOf(lines(BASE), lines(childText)) });
    expect(c?.behind).toBeUndefined();
  });

  it("keeps a document that only its parent changes", async () => {
    await withSet();
    const rules = "# Rules\n\nOne.\nTwo.\n";
    await setDocument(t.db, "birthday-party", "rules", rules);
    await addProposal(t.db, { id: "A", number: 1, changes: { rules: rules.replace("One.", "Uno.") } });
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: childText } });
    const c = (await snap()).sets[0]?.proposals[1];
    expect(c?.edits).toEqual({
      rules: editsOf(lines(rules), lines(rules.replace("One.", "Uno."))),
      bylaws: editsOf(lines(BASE), lines(childText)),
    });
  });

  it("is rebased onto its parent's rebased text when the parent is itself behind", async () => {
    await amended();
    const next = BASE.replace("# Bylaws", "# TBP Bylaws");
    await setDocument(t.db, "birthday-party", "bylaws", next);
    const [a, c] = (await snap()).sets[0]?.proposals ?? [];
    expect(a?.behind).toEqual({ onto: "adopted", result: "rebased" });
    expect(c?.behind).toEqual({ onto: "A", result: "rebased" });
    const both = next.replace("The seat is B.", "The seat is C.").replace("The term is one year.", "The term is three years.");
    expect(c?.edits).toEqual({ bylaws: editsOf(lines(next), lines(both)) });
  });

  it("shares its parent's conflict: no edits, and the parent's changes are not dropped into a false 'rebased'", async () => {
    await amended();
    await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("The seat is B.", "The seat is E."));
    const [a, c] = (await snap()).sets[0]?.proposals ?? [];
    expect(a?.behind).toMatchObject({ onto: "adopted", result: "conflict", written: { bylaws: { base: BASE } } });
    // The amendment's own change stays readable against the parent wording it was written on.
    expect(c?.behind).toMatchObject({
      onto: "A",
      result: "conflict",
      written: { bylaws: { edits: [[9, 10, ["The term is three years."]]] } },
    });
    expect(c?.edits).toEqual({ bylaws: [] });
  });

  it("is behind when its parent is behind on a document the amendment does not change", async () => {
    await withSet();
    const rules = "# Rules\n\nOne.\nTwo.\n\nThree.\n";
    await setDocument(t.db, "birthday-party", "rules", rules);
    await addProposal(t.db, { id: "A", number: 1, changes: { rules: rules.replace("One.", "Uno.") } });
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: childText } });
    const next = rules.replace("Three.", "Tres.");
    await setDocument(t.db, "birthday-party", "rules", next);
    const c = (await snap()).sets[0]?.proposals[1];
    expect(c?.behind).toEqual({ onto: "A", result: "rebased" });
    expect(c?.edits).toEqual({
      bylaws: editsOf(lines(BASE), lines(childText)),
      rules: editsOf(lines(next), lines(next.replace("One.", "Uno."))),
    });
  });

  it("is rebased, not empty, when its parent's changes are already in the adopted text", async () => {
    await withSet();
    const rules = "# Rules\n\nOne.\nTwo.\n";
    await setDocument(t.db, "birthday-party", "rules", rules);
    await addProposal(t.db, { id: "A", number: 1, changes: { rules: rules.replace("One.", "Uno.") } });
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: childText } });
    await setDocument(t.db, "birthday-party", "rules", rules.replace("One.", "Uno."));
    const [a, c] = (await snap()).sets[0]?.proposals ?? [];
    expect(a?.behind).toEqual({ onto: "adopted", result: "empty" });
    expect(c?.behind).toEqual({ onto: "A", result: "rebased" });
  });
});
