// The stored snapshot (SPEC §7): every patched route leaves a body equal to a fresh assembly of the same data; every other write leaves
// it stale for the next read to rebuild; and no write ever depends on it.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import { fingerprint } from "../core/members";
import { redactSnapshot } from "../core/redact";
import { restated } from "../core/decision";
import type { Snapshot } from "../core/snapshot";
import { splitlines } from "../core/merge/merge";
import type { D1 } from "./d1";
import { chainBases } from "./propose";
import { handleRead, type ReadDeps } from "./read";
import { addComment, addMember, addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { commitStored, type Patch } from "./stored";
import { MAX_BODY, storeSnapshot } from "./storedBody";
import { KEY, NOW, ORIGIN, fakeCache, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import type { WriteDeps } from "./write";
import type { Ctx } from "./writeKit";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const { call, deps, afterRead, archive: exportArchive, restore } = writeKit(() => t.db);
let logged: string[] = [];
beforeEach(async () => {
  await t.reset();
  logged = [];
  vi.spyOn(console, "log").mockImplementation((m: string) => void logged.push(m));
  vi.spyOn(console, "error").mockImplementation((m: string) => void logged.push(m));
  vi.spyOn(console, "warn").mockImplementation((m: string) => void logged.push(m));
});
afterEach(() => vi.restoreAllMocks());

const SET = "birthday-party";
const PAT = "pat@example.org";
const LEE = "lee@example.org";
const CHAIR = "chair@example.org";
const ADMIN = "admin@example.org";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
  { id: "rejected", label: "Rejected", applies_to: ["proposal"], decided: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true, roles: ["chair"] },
];
const BASE = "# Bylaws\n\n## Article I\n\nOne.\nTwo.\nThree.\nFour.\nFive.\nSix.\nSeven.\nEight.\n";
const RULES = "# Rules\n\nAlpha.\nBeta.\nGamma.\nDelta.\n";
const HOUSE = "# House\n\nRule.\n";

const doc = (id: string) => ({ id, file: `${id}.md`, title: id, amendment_rules: [] });
const seed = async () => {
  // The first set in order holds no proposal, so a proposal's path in the body is not in set 0.
  await addSet(
    t.db,
    "other",
    {
      statuses: [{ id: "discussing", label: "Discussing", applies_to: ["proposal", "amendment"], default: true }],
      documents: [doc("house")],
    },
    0,
  );
  await addSet(
    t.db,
    SET,
    { statuses: STATUSES, template: [{ heading: "Justification", role: "rationale" }], documents: [doc("bylaws"), doc("rules")] },
    1,
  );
  await setDocument(t.db, "other", "house", HOUSE);
  await setDocument(t.db, SET, "bylaws", BASE);
  await setDocument(t.db, SET, "rules", RULES);
  for (const [email, name, roles, admin] of [
    [PAT, "Pat Member", { [SET]: "member", other: "member" }, false],
    [LEE, "Lee Member", { [SET]: "member" }, false],
    [CHAIR, "Chris Chair", { [SET]: "chair" }, false],
    [ADMIN, "Ada Admin", {}, true],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles, admin });
};

const readDeps = (over: Partial<ReadDeps> = {}): ReadDeps => ({ ...deps(), ...over });
const read = async (over: Partial<ReadDeps> = {}, as: string | null = PAT, headers: Record<string, string> = {}) =>
  (await handleRead(
    new Request(`${ORIGIN}/api/snapshot`, { headers: { ...(as && { "x-email": as }), ...headers } }),
    readDeps({ ...over, ...(as === null && { verify: async () => new Response(null, { status: 401 }) }) }),
  ))!;
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
const held = () => t.db.prepare("SELECT revision, body FROM snapshot_body").first<{ revision: number; body: string }>();
const fresh = async (now: string) => JSON.parse(JSON.stringify(await assembleSnapshot(t.db, { now: () => now }))) as Snapshot;
/** The stored body is at the data's version and is what the assembler would say now. */
const expectCurrent = async () => {
  const row = (await held())!;
  expect(row.revision).toBe(await version());
  const body = JSON.parse(row.body) as Snapshot;
  expect(body).toEqual(await fresh(body.generatedAt));
  return body;
};
const expectStale = async () => expect((await held())!.revision).toBeLessThan(await version());
/** A read after a write the patch left behind: it serves a fresh assembly and stores it. */
const rebuild = async () => {
  await expectStale();
  const res = await read();
  expect(res.status).toBe(200);
  return expectCurrent();
};
const ok = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(201);
  return json(res);
};
/** A write made while the body is current, which must leave it current. */
const patched = async (write: () => Promise<Response>) => {
  const out = await ok(await write());
  await expectCurrent();
  return out;
};
/** The tests' starting point: a stored body of the data as it is. */
const prime = async () => {
  await t.db.prepare("DELETE FROM snapshot_body").run();
  expect((await read()).status).toBe(200);
  await expectCurrent();
};

const proposal = async (number: number) =>
  (await t.db
    .prepare("SELECT id, parent_id, state, lock_state, status_id, current_rev FROM proposals WHERE set_id = ? AND number = ?")
    .bind(SET, number)
    .first<{ id: string; parent_id: string | null; state: string; lock_state: string; status_id: string; current_rev: number }>())!;
/** The text each document is currently written on below `parent`, and its hash; the proposal's own where it changes the document. */
const textsFor = (parent: string | null) => chainBases(t.db, SET, parent, true);
const own = async (id: string) =>
  JSON.parse(
    (await t.db
      .prepare(
        "SELECT r.changes_json AS c FROM proposals p JOIN proposal_revisions r ON r.set_id = p.set_id AND r.proposal_id = p.id AND r.rev = p.current_rev WHERE p.set_id = ? AND p.id = ?",
      )
      .bind(SET, id)
      .first<{ c: string }>())!.c,
  ) as Array<{ docId: string; baseSha: string; text: string }>;

type Edits = Partial<Record<"bylaws" | "rules", (text: string) => string>>;
/** Changes for `edits` written on what an amendment of `parent` (or a proposal) has to be written on. */
const changes = async (parent: string | null, edits: Edits) => {
  const bases = await textsFor(parent);
  return Object.entries(edits).map(([doc, edit]) => ({ doc, baseSha: bases.expected.get(doc)!, text: edit(bases.text.get(doc)!) }));
};
const say = (from: string, to: string) => (text: string) => {
  expect(text).toContain(from);
  return text.replace(from, to);
};
const draftBody = (title: string) => ({ set: SET, title, sections: [{ heading: "Justification", text: "Because." }] });
const propose = async (edits: Edits, parent?: number, over: Record<string, unknown> = {}) =>
  call(
    "/api/propose",
    {
      ...draftBody("Move it"),
      changes: await changes(parent === undefined ? null : (await proposal(parent)).id, edits),
      ...(parent !== undefined && { parent }),
      ...over,
    },
    PAT,
  );
/** An edit of #n written on the current base: `edits` apply to its own wording where it has one. */
const edit = async (number: number, edits: Edits, over: Record<string, unknown> = {}, d?: WriteDeps) => {
  const p = await proposal(number);
  const bases = await textsFor(p.parent_id);
  const mine = await own(p.id);
  const docs = new Set([...mine.map((c) => c.docId), ...Object.keys(edits)]);
  const next = [...docs].map((doc) => {
    const was = mine.find((c) => c.docId === doc);
    const text = (edits[doc as "bylaws" | "rules"] ?? ((s: string) => s))(was?.text ?? bases.text.get(doc)!);
    return { doc, baseSha: was?.baseSha ?? bases.expected.get(doc)!, text };
  });
  return call(`/api/proposal/${number}/edit`, { ...draftBody("Move it"), expectedRev: p.current_rev, changes: next, ...over }, PAT, d);
};
const status = (number: number, over: Record<string, unknown>, as = CHAIR, d?: WriteDeps) =>
  call("/api/status", { set: SET, number, ...over }, as, d);
const consider = async (n: number, over: Record<string, unknown> = {}) =>
  status(n, { event: "consider", expectedRev: (await proposal(n)).current_rev, ...over });
const release = (n: number) => status(n, { event: "return_to_drafting", note: "Sent back" });
const decide = async (n: number, to: string, over: Record<string, unknown> = {}) =>
  status(n, { event: "status", status: to, expectedRev: (await proposal(n)).current_rev, tally: { yes: 5, no: 1, abstain: 0 }, ...over });
const standing = async (number: number) =>
  (await t.db
    .prepare("SELECT MAX(id) AS id FROM status_events WHERE set_id = ? AND proposal_id = ? AND event_kind = 'status'")
    .bind(SET, (await proposal(number)).id)
    .first<{ id: number }>())!.id;
const comment = (number: number, over: Record<string, unknown> = {}, d?: WriteDeps) =>
  call("/api/comment", { set: SET, number, body: "Said so.", ...over }, LEE, d);
const agree = async (n: number, edits: Edits, over: Record<string, unknown> = {}, d?: WriteDeps) => {
  const p = await proposal(n);
  const bases = await textsFor(p.parent_id);
  const mine = await own(p.id);
  const next = mine.map((c) => ({
    doc: c.docId,
    baseSha: bases.expected.get(c.docId)!,
    text: (edits[c.docId as "bylaws" | "rules"] ?? ((s: string) => s))(c.text),
  }));
  return call(`/api/proposal/${n}/agree`, { set: SET, expectedRev: p.current_rev, changes: next, ...over }, CHAIR, d);
};
const IDEA = "0f0b6b1e-3b7a-4f43-9d0c-1a2b3c4d5e6f";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const capture = async (ideaId = IDEA) =>
  call(
    "/api/passage-ideas",
    { set: SET, ideaId, anchor: { docId: "bylaws", sha: await sha(BASE), start: 4, end: 5 }, title: "An idea", question: "Why one?" },
    PAT,
  );
/** A suggestion on line `One.`'s place in #n's own wording of the bylaws. */
const suggest = async (number: number, suggestionId: string, replacement: string) => {
  const p = await proposal(number);
  const text = (await own(p.id)).find((c) => c.docId === "bylaws")?.text ?? (await textsFor(p.parent_id)).text.get("bylaws")!;
  return call(
    "/api/wording-suggestions",
    {
      set: SET,
      target: { number },
      suggestionId,
      sourceRev: p.current_rev,
      range: { docId: "bylaws", sha: await sha(text), start: 4, end: 5 },
      replacement,
    },
    LEE,
  );
};
const review = async (number: number, suggestionId: string, action: "accept" | "dismiss", d?: WriteDeps) =>
  call(`/api/wording-suggestions/${suggestionId}/review`, { set: SET, expectedRev: (await proposal(number)).current_rev, action }, PAT, d);
/** A write no patch covers, done as the bulk writers do: the data and the version move, the body does not. */
const adopt = async (text: string, doc = "bylaws") => {
  await setDocument(t.db, SET, doc, text);
  await t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run();
};

describe("each patched write leaves the stored body equal to a fresh assembly", () => {
  beforeEach(async () => {
    await seed();
    await ok(await propose({ bylaws: say("One.", "Uno.") })); // #1 A
    await prime();
  });

  it("stays equal when an edit of the title and reason alone keeps the text it was written on", async () => {
    await adopt(BASE.replace("Eight.", "Acht."));
    await rebuild();
    await patched(() => edit(1, {}, { title: "Said better" }));
    expect(await own("A")).toMatchObject([{ baseSha: await sha(BASE) }]);
  });

  it("drops `wordingFrom` from the body when new wording follows competing versions related", async () => {
    const { id, number } = (await ok(await propose({ rules: say("Beta.", "Bravo.") }))) as { id: string; number: number };
    const alternatives = [(await proposal(1)).id];
    const related = await call(`/api/proposal/${number}/alternatives`, { set: SET, expectedRev: 1, alternatives }, CHAIR);
    expect(related.status, await related.clone().text()).toBe(201);
    await read();
    const stored = async () => (await expectCurrent()).sets.find((x) => x.id === SET)!.proposals.find((p) => p.id === id);
    expect(await stored()).toMatchObject({ revision: 2, wordingFrom: 1 });
    await patched(() => edit(number, { rules: say("Bravo.", "Beth.") }));
    expect((await stored())?.revision).toBe(3);
    expect(await stored()).not.toHaveProperty("wordingFrom");
  });

  it("comments, quoted or not, in the order the assembler gives them", async () => {
    await addComment(t.db, { proposal: "A", body: "From later", at: "2027-01-01T00:00:00Z" });
    await prime();
    await patched(() => comment(1, { quote: "Uno." }));
    await patched(() => comment(1));
    expect((await expectCurrent()).sets[1]!.proposals[0]!.comments.map((c) => c.body)).toEqual(["Said so.", "Said so.", "From later"]);
  });

  it("a reply and a withdrawn comment", async () => {
    const { id } = (await patched(() => comment(1))) as { id: number };
    await patched(() => comment(1, { replyTo: id }));
    await patched(() => call("/api/comment/withdraw", { set: SET, id }, LEE));
    const [first, reply] = (await expectCurrent()).sets[1]!.proposals[0]!.comments;
    expect(first).toMatchObject({ id, body: "Said so.", withdrawnAt: expect.any(String) });
    expect(reply).toMatchObject({ replyTo: id });
    expect(reply).not.toHaveProperty("withdrawnAt");
  });

  it.each(["public", "redacted"])("a withdrawn comment on a %s instance, without its words", async (visibility) => {
    await t.db.prepare("UPDATE instance_settings SET visibility = ?, data_version = data_version + 1").bind(visibility).run();
    await prime();
    const { id } = (await patched(() => comment(1, { quote: "One." }))) as { id: number };
    await patched(() => call("/api/comment/withdraw", { set: SET, id }, LEE));
    const [c] = (await expectCurrent()).sets[1]!.proposals[0]!.comments;
    expect(c).toMatchObject({ id, body: "", withdrawnAt: expect.any(String) });
    expect(c).not.toHaveProperty("quote");
    expect(await t.db.prepare("SELECT quote, body FROM comments").first()).toEqual({ quote: "One.", body: "Said so." });
  });

  it("a comment withdrawn while private, whose words go once anyone can read the site", async () => {
    const { id } = (await patched(() => comment(1, { quote: "One." }))) as { id: number };
    await patched(() => call("/api/comment/withdraw", { set: SET, id }, LEE));
    await t.db.prepare("UPDATE instance_settings SET visibility = 'public', data_version = data_version + 1").run();
    await prime();
    const [c] = (await expectCurrent()).sets[1]!.proposals[0]!.comments;
    expect(c).toMatchObject({ id, body: "" });
    expect(c).not.toHaveProperty("quote");
  });

  it("filing: a proposal, amendments two deep, and each amendment's stored edit list", async () => {
    await patched(() => propose({ rules: say("Beta.", "Bravo.") }));
    await patched(() => propose({ bylaws: say("Two.", "Dos.") }, 1));
    await patched(() =>
      propose({ bylaws: say("Three.", "Tres."), rules: say("Alpha.", "Alfa.") }, 3, { condition: "If #1 passes", alternatives: ["B"] }),
    );
    const lists = await t.db.prepare("SELECT proposal_id, rev, doc_id FROM snapshot_edits ORDER BY proposal_id, doc_id").all();
    expect(lists.results).toEqual([
      { proposal_id: "A.a1", rev: 1, doc_id: "bylaws" },
      { proposal_id: "A.a1.a1", rev: 1, doc_id: "bylaws" },
      { proposal_id: "A.a1.a1", rev: 1, doc_id: "rules" },
    ]);
    await patched(() => comment(4));
  });

  it("filing in the first set, which had no proposal and so no path", async () => {
    await patched(async () =>
      call(
        "/api/propose",
        {
          set: "other",
          title: "First",
          sections: [],
          changes: [{ doc: "house", baseSha: await sha(HOUSE), text: HOUSE.replace("Rule.", "A rule.") }],
        },
        PAT,
      ),
    );
    await patched(async () => call("/api/comment", { set: "other", number: 2, body: "Here." }, PAT));
  });

  it("filing an amendment under a parent that is behind, and one offered from a suggestion on wording under consideration", async () => {
    await adopt(BASE.replace("Eight.", "Ocho."));
    await prime();
    await patched(() => propose({ bylaws: say("Two.", "Dos.") }, 1));
    expect((await expectCurrent()).sets[1]!.proposals[1]!.behind).toBeDefined();

    await ok(await propose({ rules: say("Beta.", "Bravo.") })); // #3 B
    await ok(await suggest(3, uuid(1), "Won."));
    await ok(await consider(3));
    await ok(await agree(3, { rules: say("Gamma.", "Gam.") }));
    await prime();
    const bylaws = (await textsFor("B")).text.get("bylaws")!;
    const baseSha = await sha(bylaws);
    await patched(() =>
      call(
        "/api/propose",
        {
          ...draftBody("Offered"),
          parent: 3,
          suggestionOffer: { suggestionId: uuid(1), expectedRev: 2, range: { docId: "bylaws", sha: baseSha, start: 4, end: 5 } },
          changes: [{ doc: "bylaws", baseSha, text: bylaws.replace("One.", "Won.") }],
        },
        PAT,
      ),
    );
  });

  it("filing an idea, and the committee-only writes before it, which change nothing the snapshot shows", async () => {
    await patched(() => capture());
    await patched(async () =>
      call(
        `/api/passage-ideas/${IDEA}/edit`,
        { ...draftBody("Idea wording"), expectedRev: 1, changes: await changes(null, { bylaws: say("One.", "Ein.") }) },
        PAT,
      ),
    );
    await patched(() => call(`/api/passage-ideas/${IDEA}/reply`, { set: SET, replyId: uuid(2), body: "A committee reply" }, LEE));
    await patched(() => call(`/api/passage-ideas/${IDEA}/resolve`, { set: SET, resolved: true }, PAT));
    await patched(() => call(`/api/passage-ideas/${IDEA}/resolve`, { set: SET, resolved: false }, PAT));
    await patched(() => suggest(1, uuid(3), "Another."));
    await patched(() => review(1, uuid(3), "dismiss"));
    await patched(() => call(`/api/passage-ideas/${IDEA}/file`, { set: SET, expectedRev: 2, expectedVisibility: "private" }, PAT));
    expect((await expectCurrent()).sets[1]!.proposals.map((p) => p.number)).toEqual([1, 2]);
  });

  it("rewordedAt is the time of the revision that changed the wording: an edit, an accepted suggestion, agreed wording, a fold", async () => {
    // Each write has its own time, so that one carried over from another would show.
    const time = (n: number) => `2026-12-0${n}T12:00:00Z`;
    const at = (n: number) => deps({ now: () => time(n) });
    const a = async () => (await expectCurrent()).sets[1]!.proposals.find((p) => p.id === "A")!;
    /** For the writes no patch covers: the next read assembles, and the mark reads as before. */
    const unmoved = async (write: () => Promise<Response>, mark: string) => {
      await ok(await write());
      await rebuild();
      expect((await a()).rewordedAt).toBe(mark);
    };
    const reasons = { sections: [{ heading: "Justification", text: "Other reasons." }] };
    expect(await a()).not.toHaveProperty("rewordedAt");
    await patched(() => edit(1, {}, reasons, at(1)));
    expect(await a()).not.toHaveProperty("rewordedAt");
    await patched(() => edit(1, { bylaws: say("Uno.", "Eins.") }, {}, at(2)));
    expect((await a()).rewordedAt).toBe(time(2));
    await patched(() => edit(1, {}, { sections: [{ heading: "Justification", text: "Third reasons." }] }, at(3)));
    expect((await a()).rewordedAt).toBe(time(2));
    await patched(() => edit(1, { bylaws: say("Eins.", "Uno.") }, {}, at(4))); // back to what was filed
    expect((await a()).rewordedAt).toBe(time(4));
    await patched(() => suggest(1, uuid(5), "Un."));
    await patched(() => review(1, uuid(5), "accept", at(5)));
    expect((await a()).rewordedAt).toBe(time(5));
    await patched(() => agree(1, { bylaws: say("Un.", "Ein.") }, {}, at(6)));
    expect((await a()).rewordedAt).toBe(time(6));

    const rev = async () => (await proposal(1)).current_rev;
    await unmoved(
      async () => call("/api/proposal/1/title", { set: SET, expectedRev: await rev(), title: "Put right" }, CHAIR, at(7)),
      time(6),
    );
    await ok(await propose({ rules: say("Beta.", "Bravo.") })); // #2 B
    await unmoved(() => call("/api/proposal/1/goes-with", { set: SET, add: "B", seen: 0 }, CHAIR, at(7)), time(6));
    await ok(await propose({ rules: say("Gamma.", "Gam.") })); // #3 C
    await unmoved(
      async () => call("/api/proposal/1/alternatives", { set: SET, expectedRev: await rev(), alternatives: ["C"] }, CHAIR, at(7)),
      time(6),
    );
    await adopt(BASE.replace("Eight.", "Ocho."));
    await rebuild();
    await unmoved(async () => call("/api/proposal/1/rebase", { set: SET, expectedRev: await rev() }, CHAIR, at(7)), time(6));
    await patched(() => decide(1, "recommended"));
    await unmoved(
      async () => call("/api/proposal/1/condition", { set: SET, expectedRev: await rev(), condition: "If #B." }, CHAIR, at(7)),
      time(6),
    );
  });

  it("rewordedAt follows a blank's choices and a folded amendment", async () => {
    const time = (n: number) => `2026-12-0${n}T12:00:00Z`;
    const at = (n: number) => deps({ now: () => time(n) });
    const a = async () => (await expectCurrent()).sets[1]!.proposals[0]!;
    const blank = (candidate: string) => ({ blanks: { n: { label: "Number", candidates: [candidate] } } });
    await patched(() => edit(1, { bylaws: say("Uno.", "[[n]] times.") }, blank("1"), at(1)));
    await patched(() => edit(1, {}, blank("2"), at(2)));
    expect((await a()).rewordedAt).toBe(time(2));
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1)); // #2 amends A
    await patched(() => decide(2, "adopted"));
    await ok(await call("/api/proposal/2/fold", { set: SET, expectedRev: 1 }, CHAIR, at(3)));
    await rebuild();
    expect((await a()).rewordedAt).toBe(time(3));
  });

  it("accepting a suggestion is a wording write: the proposal and what amends it", async () => {
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1));
    await ok(await suggest(1, uuid(4), "Un."));
    await prime();
    await patched(() => review(1, uuid(4), "accept"));
    expect((await expectCurrent()).sets[1]!.proposals[1]!.behind).toEqual({ onto: "A", result: "rebased" });
  });

  it("status, formal consideration and its release; the bound wording reads current, then is spelled out when the wording moves", async () => {
    await patched(() => status(1, { event: "status", status: "discussing" }));
    await patched(() => consider(1));
    await patched(() => release(1));
    expect((await expectCurrent()).sets[1]!.proposals[0]!.considerationHistory[1]!.wording!.edits).toBe("current");
    await patched(() => edit(1, { bylaws: say("Uno.", "Eins.") }));
    const p = (await expectCurrent()).sets[1]!.proposals[0]!;
    expect(p.considerationHistory.map((e) => e.wording!.edits)).not.toContain("current");
  });

  it("a decision, a placement vote, and reconsideration", async () => {
    await patched(() => consider(1));
    await patched(() =>
      decide(1, "recommended", { roll: [{ member: "Pat Member", vote: "yes" }], tally: undefined, note: "Carried", ballot: "B-1" }),
    );
    await patched(async () =>
      call(
        "/api/proposal/1/placement",
        {
          set: SET,
          decision: await standing(1),
          expectedRev: 1,
          expected: 0,
          question: "If time permits?",
          placement: "reserve",
          carried: true,
          consensus: true,
        },
        CHAIR,
      ),
    );
    await patched(async () => status(1, { event: "status", reconsidersEventId: await standing(1), note: "Reopened" }));
  });

  it("a decision on an amendment binds explicit wording and its base; considering one below a decision reopens it in the same patch", async () => {
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1)); // #2
    await ok(await propose({ bylaws: say("Three.", "Tres.") }, 2)); // #3
    await prime();
    await patched(() => decide(2, "adopted"));
    expect((await expectCurrent()).sets[1]!.baseTexts).toBeDefined();
    await patched(() =>
      consider(3, { note: "The committee agreed", reopens: [] }).then(async (r) =>
        r.status === 201 ? r : consider(3, { note: "The committee agreed", reopens: [await standing(2)] }),
      ),
    );
  });

  it("Update on a decided proposal: the decision keeps the wording it was taken on, spelled out, and a rebuild agrees", async () => {
    await patched(() => decide(1, "recommended"));
    await adopt(BASE.replace("Eight.", "Ocho."));
    await rebuild();
    await ok(await call("/api/proposal/1/rebase", { set: SET, expectedRev: 1 }, CHAIR));
    const p = (await rebuild()).sets[1]!.proposals[0]!;
    expect(p).toMatchObject({ status: "recommended", locked: true, revision: 2, wordingRevision: 1, restatedAt: NOW });
    expect(p.behind).toBeUndefined();
    const { wording } = p.statusHistory.at(-1)!;
    expect(wording!.boundRev).toBe(1);
    expect(wording!.edits).toMatchObject({ bylaws: { baseSha: await sha(BASE) } });
    // A write patched onto that body afterwards still leaves it equal to a fresh one.
    await patched(() => call("/api/comment", { set: SET, number: 1, body: "Noted" }, PAT));
  });

  it("a top-level proposal in conflict keeps its last wording through a patched write, and its author's edit brings it up to date", async () => {
    await adopt(BASE.replace("One.", "Eins."));
    await rebuild();
    await patched(() => call("/api/comment", { set: SET, number: 1, body: "Noted" }, PAT));
    const behind = (await expectCurrent()).sets[1]!.proposals[0]!.behind!;
    expect(behind).toMatchObject({ onto: "adopted", result: "conflict", written: { bylaws: { base: BASE } } });
    const now = BASE.replace("One.", "Eins.");
    await patched(async () => edit(1, {}, { changes: [{ doc: "bylaws", baseSha: await sha(now), text: now.replace("Eins.", "Uno.") }] }));
    expect((await expectCurrent()).sets[1]!.proposals[0]!).not.toHaveProperty("behind");
  });

  /** #1 recommended at revision 1, then restated by an Update at revision 2. */
  const restate = async () => {
    await ok(await decide(1, "recommended"));
    await adopt(BASE.replace("Eight.", "Ocho."));
    await ok(await call("/api/proposal/1/rebase", { set: SET, expectedRev: 1 }, CHAIR));
    await rebuild();
  };
  const reopen = async () => ok(await status(1, { event: "status", reconsidersEventId: await standing(1), note: "Reopened" }));
  const lastBound = async () =>
    (await t.db.prepare("SELECT bound_rev FROM status_events ORDER BY id DESC LIMIT 1").first<{ bound_rev: number | null }>())!.bound_rev;
  const privateRecord = async () =>
    json(
      (await handleRead(
        new Request(`${ORIGIN}/api/passage-ideas?set=${SET}&number=1`, { headers: { "x-email": LEE } }),
        deps() as unknown as ReadDeps,
      ))!,
    );

  it("a placement vote after an Update binds the wording decided, so the instance still backs up and restores", async () => {
    await restate();
    await ok(
      await call(
        "/api/proposal/1/placement",
        {
          set: SET,
          decision: await standing(1),
          expectedRev: 2,
          expected: 0,
          question: "If time permits?",
          placement: "reserve",
          carried: true,
          consensus: true,
        },
        CHAIR,
      ),
    );
    expect(await lastBound()).toBe(1);
    await expectCurrent();
    const archive = await exportArchive(ADMIN);
    expect(archive).not.toHaveProperty("error");
    await ok(await restore(archive, ADMIN));
  });

  it("a restated decision reopened: members suggest on the wording the page shows, also after competing versions are ticked", async () => {
    await restate();
    await reopen();
    expect(await privateRecord()).toMatchObject({ revision: 2, canSuggest: true });
    await ok(await suggest(1, uuid(7), "Un."));
    await ok(await propose({ bylaws: say("Two.", "Dos.") }));
    await ok(await call("/api/proposal/1/alternatives", { set: SET, expectedRev: 2, alternatives: ["B"] }, CHAIR));
    expect((await proposal(1)).current_rev).toBe(3);
    expect(await privateRecord()).toMatchObject({ revision: 3, canSuggest: true });
    await ok(await suggest(1, uuid(8), "Eins."));
    await ok(await release(1));
    expect(await lastBound()).toBe(3); // the wording put back is the one that was before the committee
  });

  it("a restated decision reopened and taken again is a decision on the wording as it stands, no longer a restated one", async () => {
    await restate();
    await reopen();
    await ok(await decide(1, "recommended"));
    const p = (await expectCurrent()).sets[1]!.proposals[0]!;
    expect(p.statusHistory.at(-1)).toMatchObject({ boundRev: 2, wording: { edits: "current" } });
    expect(restated(p, p.statusHistory.at(-1)!)).toBe(false);
  });

  it("an amendment whose parent was restated is behind until its own Update, and is then restated on that parent", async () => {
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1));
    await ok(await decide(2, "adopted"));
    await adopt(BASE.replace("Eight.", "Ocho."));
    await ok(await call("/api/proposal/1/rebase", { set: SET, expectedRev: 1 }, CHAIR));
    const child = async () => (await rebuild()).sets[1]!.proposals[1]!;
    const before = await child();
    expect(before.behind).toEqual({ onto: "A", result: "rebased" });
    expect(restated(before, before.statusHistory.at(-1)!)).toBe(false);
    await ok(await call("/api/proposal/2/rebase", { set: SET, expectedRev: 1 }, CHAIR));
    const after = await child();
    expect(after.behind).toBeUndefined();
    expect(restated(after, after.statusHistory.at(-1)!)).toBe(true);
  });

  it("an edit after an Update: one of the reasons keeps it restated, one of the wording does not", async () => {
    await adopt(BASE.replace("Eight.", "Ocho."));
    await ok(await call("/api/proposal/1/rebase", { set: SET, expectedRev: 1 }, CHAIR));
    await rebuild();
    await patched(() => edit(1, {}, { sections: [{ heading: "Justification", text: "Other reasons." }] }));
    expect((await expectCurrent()).sets[1]!.proposals[0]!.restatedAt).toBe(NOW);
    await patched(() => edit(1, { bylaws: say("Uno.", "Eins.") }));
    expect((await expectCurrent()).sets[1]!.proposals[0]!).not.toHaveProperty("restatedAt");
  });

  it("a decision on a proposal that is behind binds its wording against the earlier adopted text", async () => {
    await adopt(BASE.replace("Eight.", "Ocho."));
    await prime();
    await patched(() => consider(1));
    await patched(() => decide(1, "recommended"));
    const set = (await expectCurrent()).sets[1]!;
    expect(set.baseTexts?.[await sha(BASE)]).toBe(BASE);
  });

  it("a wording edit: amendments below rebase, conflict, come out empty, and grandchildren follow, across two documents", async () => {
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1)); // #2: rebases
    await ok(await propose({ bylaws: say("Three.", "Tres.") }, 1)); // #3: conflicts
    await ok(await propose({ bylaws: say("Seven.", "Siete.") }, 1)); // #4: empty
    await ok(await propose({ bylaws: say("Five.", "Cinco."), rules: say("Beta.", "Bravo.") }, 2)); // #5: below #2
    await prime();
    await patched(() => edit(1, { bylaws: (s) => say("Three.", "Drei.")(say("Seven.", "Siete.")(s)), rules: say("Delta.", "Echo.") }));
    const behind = (await expectCurrent()).sets[1]!.proposals.map((p) => p.behind?.result);
    // #5's rules edit sits on the current adopted text, which #2 now changes elsewhere: #5 rebases.
    expect(behind).toEqual([undefined, "rebased", "conflict", "empty", "rebased"]);
    // The wording back as it was: every amendment current again.
    await patched(() => edit(1, { bylaws: (s) => say("Drei.", "Three.")(say("Siete.", "Seven.")(s)), rules: say("Echo.", "Delta.") }));
    // An edit of the title alone leaves what amends it as it is.
    await patched(() => edit(1, {}, { title: "Renamed", condition: "Only then" }));
    await patched(() => edit(1, {}, { title: "Renamed again" }));
    // An amendment's own edit, with one below it.
    await patched(() => edit(2, { bylaws: say("Dos.", "Zwei.") }));
  });

  it("a title-only edit of an amendment keeps its stored edit list for the new revision", async () => {
    await patched(() => propose({ bylaws: say("Two.", "Dos.") }, 1)); // #2
    await patched(() => edit(2, {}, { title: "Renamed" }));
    const lists = await t.db
      .prepare("SELECT rev, edits_json FROM snapshot_edits WHERE proposal_id = 'A.a1' ORDER BY rev")
      .all<{ rev: number; edits_json: string }>();
    expect(lists.results.map((r) => r.rev)).toEqual([1, 2]);
    expect(lists.results[1]!.edits_json).toBe(lists.results[0]!.edits_json);
  });

  it("a wording edit patches amendments that have no stored list yet, and stores theirs", async () => {
    const parent = (await own("A"))[0]!.text;
    await addProposal(t.db, { set: SET, id: "A.a1", number: 2, parent: "A", changes: { bylaws: parent.replace("Two.", "Dos.") } });
    await addProposal(t.db, {
      set: SET,
      id: "A.a1.a1",
      number: 3,
      parent: "A.a1",
      changes: { bylaws: parent.replace("Two.", "Dos.").replace("Six.", "Seis.") },
    });
    await prime();
    await patched(() => edit(1, { bylaws: say("Eight.", "Ocho.") }));
    expect((await t.db.prepare("SELECT count(*) AS n FROM snapshot_edits").first<{ n: number }>())!.n).toBe(2);
    await patched(() => edit(1, { bylaws: say("Seven.", "Siete.") }));
  });

  it("a wording edit keeps an amendment with no changes on its parent's wording", async () => {
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1)); // #2
    // Reachable only by restore or hand edit: empty its changes in place.
    await t.db.prepare("UPDATE proposal_revisions SET changes_json = '[]' WHERE set_id = ? AND proposal_id = ?").bind(SET, "A.a1").run();
    await prime();
    await patched(() => edit(1, { bylaws: say("Eight.", "Ocho.") }));
    const proposals = (await expectCurrent()).sets[1]!.proposals;
    expect(proposals[1]!.edits).toEqual(proposals[0]!.edits);
  });

  it("agreed wording: on an item under consideration, on a draft, and on an amendment", async () => {
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1)); // #2
    await ok(await consider(1));
    await prime();
    await patched(() => agree(1, { bylaws: say("Uno.", "Un.") }, { note: "Agreed" }));
    await patched(() => agree(1, { bylaws: say("Un.", "Ein.") }));
    await ok(await release(1));
    await prime();
    await patched(() => agree(1, { bylaws: say("Ein.", "Eine.") }));
    const bases = await textsFor("A");
    await patched(async () =>
      call(
        "/api/proposal/2/agree",
        {
          set: SET,
          expectedRev: 1,
          changes: [{ doc: "bylaws", baseSha: bases.expected.get("bylaws")!, text: bases.text.get("bylaws")!.replace("Two.", "Deux.") }],
        },
        CHAIR,
      ),
    );
  });

  it("a rationale submitted after the vote changes nothing shown; one accepted is rebuilt, and a later status on that item is left to the rebuild", async () => {
    await ok(await consider(1));
    await ok(await decide(1, "recommended"));
    await prime();
    const decision = await standing(1);
    const sent = await patched(() =>
      call(
        "/api/proposal/1/rationale",
        { set: SET, decision, revision: 1, heading: "Justification", expected: 0, text: "Why it carried." },
        LEE,
      ),
    );
    await ok(await call("/api/proposal/1/rationale/accept", { set: SET, id: sent["id"], decision, revision: 1 }, CHAIR));
    await rebuild();
    await ok(await status(1, { event: "status", reconsidersEventId: decision, note: "Again" }));
    expect(logged).toContain("write: snapshot patch declined (status, PatchDeclined: accepted rationale)");
    await rebuild();
  });
});

describe("every other write leaves the body behind, and the next read rebuilds it", () => {
  beforeEach(async () => {
    await seed();
    await ok(await propose({ bylaws: say("One.", "Uno.") }));
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1));
    await prime();
  });

  it("fold, withdraw and restore, update, settings and roster", async () => {
    await ok(await call("/api/members", { action: "rename", id: 1, name: "Pat Renamed" }, ADMIN));
    await rebuild();
    await ok(await call("/api/proposal/2/withdraw", { set: SET, expectedRev: 1, action: "withdraw" }, PAT));
    await rebuild();
    await ok(await call("/api/proposal/2/withdraw", { set: SET, expectedRev: 1, action: "restore" }, PAT));
    await rebuild();
    await ok(await decide(2, "adopted"));
    await rebuild().catch(async () => expectCurrent()); // the first write after a rebuild patches again
    await ok(await call("/api/proposal/2/fold", { set: SET, expectedRev: 1 }, CHAIR));
    await rebuild();
    await ok(await call("/api/admin/settings", { easterEggs: false }, ADMIN));
    await rebuild();
  });

  it("a restore drops the body, its paths and edit lists, and the first read rebuilds from what was restored", async () => {
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1)); // an amendment is what has an edit list
    const archive = await exportArchive(ADMIN);
    expect(Object.keys(archive).join()).not.toMatch(/snapshot/i);
    await ok(await comment(1));
    await read(); // the first read stores the body, its paths and edit lists
    expect((await t.db.prepare("SELECT count(*) AS n FROM snapshot_edits").first<{ n: number }>())!.n).toBeGreaterThan(0);
    const res = await restore(archive, ADMIN);
    await ok(res);
    for (const table of ["snapshot_body", "snapshot_paths", "snapshot_edits"])
      expect((await t.db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n, table).toBe(0);
    expect((await read()).status).toBe(200);
    expect((await expectCurrent()).sets[1]!.proposals[0]!.comments).toEqual([]);
  });
});

describe("a write never depends on the stored body", () => {
  beforeEach(async () => {
    await seed();
    await ok(await propose({ bylaws: say("One.", "Uno.") }));
    await ok(await propose({ bylaws: say("Two.", "Dos.") }, 1));
    await prime();
  });

  /** A database whose patch statements fail when the batch runs: the whole batch rolls back. */
  const broken = (): WriteDeps => {
    const db: D1 = {
      prepare: (sql) =>
        t.db.prepare(sql.startsWith("UPDATE snapshot_body") ? sql.replace("UPDATE snapshot_body", "UPDATE snapshot_gone") : sql),
      batch: (s) => t.db.batch(s),
    };
    return deps({ db });
  };
  const nothing = async () => {};
  const considered = async () => void (await ok(await consider(1)));
  const decided = async () => {
    await considered();
    await ok(await decide(1, "recommended"));
  };
  const suggested = async () => void (await ok(await suggest(1, uuid(7), "Un.")));
  const captured = async () => void (await ok(await capture()));
  const edited = async () => {
    await captured();
    await ok(
      await call(
        `/api/passage-ideas/${IDEA}/edit`,
        { ...draftBody("Idea wording"), expectedRev: 1, changes: await changes(null, { bylaws: say("One.", "Ein.") }) },
        PAT,
      ),
    );
  };
  const to =
    (path: string, body: () => Promise<Record<string, unknown>> | Record<string, unknown>, as = PAT) =>
    async () =>
      call(path, await body(), as, broken());
  const routes: Array<[string, () => Promise<void>, () => Promise<Response>]> = [
    ["a comment", nothing, () => comment(1, {}, broken())],
    ["a status", nothing, () => status(1, { event: "status", status: "discussing" }, CHAIR, broken())],
    [
      "a placement vote",
      decided,
      to(
        "/api/proposal/1/placement",
        async () => ({
          set: SET,
          decision: await standing(1),
          expectedRev: 1,
          expected: 0,
          question: "Reserve?",
          placement: "reserve",
          carried: true,
          consensus: true,
        }),
        CHAIR,
      ),
    ],
    [
      "filing",
      nothing,
      to("/api/propose", async () => ({ ...draftBody("New"), changes: await changes(null, { rules: say("Beta.", "Bravo.") }) })),
    ],
    [
      "an edit",
      nothing,
      to("/api/proposal/1/edit", async () => ({
        ...draftBody("Edited"),
        expectedRev: 1,
        changes: [{ doc: "bylaws", baseSha: await sha(BASE), text: BASE.replace("One.", "Eins.") }],
      })),
    ],
    [
      "agreed wording",
      considered,
      to(
        "/api/proposal/1/agree",
        async () => ({
          set: SET,
          expectedRev: 1,
          changes: [{ doc: "bylaws", baseSha: await sha(BASE), text: BASE.replace("One.", "Un.") }],
        }),
        CHAIR,
      ),
    ],
    [
      "an accepted suggestion",
      suggested,
      to(`/api/wording-suggestions/${uuid(7)}/review`, () => ({ set: SET, expectedRev: 1, action: "accept" })),
    ],
    [
      "a dismissed suggestion",
      suggested,
      to(`/api/wording-suggestions/${uuid(7)}/review`, () => ({ set: SET, expectedRev: 1, action: "dismiss" })),
    ],
    [
      "a suggestion",
      nothing,
      to(
        "/api/wording-suggestions",
        async () => ({
          set: SET,
          target: { number: 1 },
          suggestionId: uuid(8),
          sourceRev: 1,
          range: { docId: "bylaws", sha: await sha((await own("A"))[0]!.text), start: 4, end: 5 },
          replacement: "Un.",
        }),
        LEE,
      ),
    ],
    [
      "a captured idea",
      nothing,
      to("/api/passage-ideas", async () => ({
        set: SET,
        ideaId: IDEA,
        anchor: { docId: "bylaws", sha: await sha(BASE), start: 4, end: 5 },
        title: "An idea",
        question: "Why?",
      })),
    ],
    ["a reply to an idea", captured, to(`/api/passage-ideas/${IDEA}/reply`, () => ({ set: SET, replyId: uuid(9), body: "A reply" }), LEE)],
    ["resolving an idea", captured, to(`/api/passage-ideas/${IDEA}/resolve`, () => ({ set: SET, resolved: true }))],
    ["filing an idea", edited, to(`/api/passage-ideas/${IDEA}/file`, () => ({ set: SET, expectedRev: 2, expectedVisibility: "private" }))],
    [
      "a submitted rationale",
      decided,
      to(
        "/api/proposal/1/rationale",
        async () => ({
          set: SET,
          decision: await standing(1),
          revision: 1,
          heading: "Justification",
          expected: 0,
          text: "Why it carried.",
        }),
        LEE,
      ),
    ],
  ];
  it.each(routes)("%s is saved when the patch fails, and the next read rebuilds", async (_, before, write) => {
    await before();
    await prime();
    logged.length = 0;
    const was = await version();
    await ok(await write());
    expect(await version()).toBe(was + 1);
    expect(logged.join()).toContain("write: batch rolled back, saving without the snapshot patch");
    expect(logged.join()).not.toContain("Said so");
    await rebuild();
  });

  it("is saved when preparing the patch fails", async () => {
    const db: D1 = {
      prepare: (sql) =>
        sql.startsWith("SELECT b.revision FROM snapshot_body") ? t.db.prepare("SELECT * FROM snapshot_gone") : t.db.prepare(sql),
      batch: (s) => t.db.batch(s),
    };
    await ok(await status(1, { event: "status", status: "discussing" }, CHAIR, deps({ db })));
    expect(logged.join()).toContain("write: snapshot patch declined");
    await rebuild();
  });

  it("does not repeat a write whose outcome is unknown", async () => {
    let batches = 0;
    const db: D1 = {
      prepare: (sql) => t.db.prepare(sql),
      batch: async (s) => {
        const out = await t.db.batch(s);
        if (++batches === 2) throw new Error("Network connection lost");
        return out;
      },
    };
    const res = await comment(1, {}, deps({ db }));
    expect(res.status).toBe(503);
    expect((await t.db.prepare("SELECT count(*) AS n FROM comments").first<{ n: number }>())!.n).toBe(1);
  });

  it("keeps the instance working without the tables at all", async () => {
    await t.db.batch(["snapshot_body", "snapshot_paths", "snapshot_edits"].map((name) => t.db.prepare(`DROP TABLE ${name}`)));
    await ok(await comment(1));
    await ok(await edit(1, { bylaws: say("Uno.", "Eins.") }));
    const res = await read();
    expect(res.status).toBe(200);
    expect(((await res.json()) as Snapshot).sets[1]!.proposals[0]!.comments).toHaveLength(1);
  });

  it("leaves a body that was already behind as it is, and a refused write leaves a current one alone", async () => {
    await adopt(BASE.replace("Eight.", "Ocho."));
    await ok(await comment(1));
    await expectStale();
    await rebuild();
    const before = (await held())!.body;
    expect((await status(1, { event: "status", status: "recommended", expectedRev: 7, consensus: true })).status).toBe(409);
    expect((await held())!.body).toBe(before);
  });

  it("two edits of one revision: one wins, and the body is the winner's", async () => {
    const send = async (to: string) =>
      call(
        "/api/proposal/1/edit",
        { ...draftBody(to), expectedRev: 1, changes: [{ doc: "bylaws", baseSha: await sha(BASE), text: BASE.replace("One.", `${to}.`) }] },
        PAT,
      );
    const both = await Promise.all([send("Left"), send("Right")]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    await expectCurrent();
  });

  it.each([false, true])(
    "a restore landing while a patch is being prepared is not patched over (a read stores the restored record first: %s)",
    async (readFirst) => {
      await addMember(t.db, { fingerprint: await fingerprint("two@example.org", KEY), name: "Second Admin", roles: {}, admin: true });
      const archive = await exportArchive(ADMIN);
      await ok(await comment(1));
      await expectCurrent();
      let armed = false;
      let fired = false;
      const db: D1 = {
        prepare: (sql) => ((armed ||= sql.startsWith("WITH RECURSIVE a(id, depth)")), t.db.prepare(sql)),
        batch: async (s) => {
          const out = await t.db.batch(s);
          if (armed && !fired) {
            fired = true;
            await ok(await restore(archive, ADMIN));
            if (readFirst) await read();
          }
          return out;
        },
      };
      await ok(
        await call(
          "/api/propose",
          { ...draftBody("Raced"), changes: await changes(null, { rules: say("Beta.", "Bravo.") }) },
          PAT,
          deps({ db }),
        ),
      );
      expect(fired).toBe(true);
      if (readFirst) await expectStale();
      else expect(await held()).toBeNull();
      expect((await read()).status).toBe(200);
      expect((await expectCurrent()).sets[1]!.proposals.at(-1)!.title).toBe("Raced");
    },
  );

  it("a write landing while a patch is being prepared leaves the body behind rather than wrong", async () => {
    let armed = false;
    let fired = false;
    const db: D1 = {
      prepare: (sql) => ((armed ||= sql.startsWith("WITH RECURSIVE a(id, depth)")), t.db.prepare(sql)),
      batch: async (s) => {
        const out = await t.db.batch(s);
        // The patch's reads, the ancestors among them, have just run: another member comments before the commit.
        if (armed && !fired) {
          fired = true;
          await ok(await comment(1));
        }
        return out;
      },
    };
    await ok(
      await call(
        "/api/propose",
        { ...draftBody("Raced"), changes: await changes(null, { rules: say("Beta.", "Bravo.") }) },
        PAT,
        deps({ db }),
      ),
    );
    expect(fired).toBe(true);
    await rebuild();
  });
});

describe("the patch keeps within the request's queries (Workers Free allows 50, a batch counting as one)", () => {
  beforeEach(seed);
  const ctxAfter = (queries: number): Ctx => ({
    deps: deps(),
    db: t.db,
    member: { fingerprint: "", name: "", admin: false, founding: null, roles: {} },
    body: {},
    now: NOW,
    route: "status",
    queries: () => queries,
  });
  const write = (ctx: Ctx, patch: Patch) =>
    commitStored(ctx, [t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1")], patch);
  const reads =
    (ctx: Ctx, n: number): Patch =>
    async () => {
      for (let i = 0; i < n; i++) await ctx.db.prepare("SELECT 1").first();
      return [];
    };

  it("declines a patch that needs more than are left, and saves the write", async () => {
    const ctx = ctxAfter(30);
    const was = await version();
    await write(ctx, reads(ctx, 10));
    expect(await version()).toBe(was + 1);
    expect(logged).toEqual(["write: snapshot patch declined (status, PatchDeclined: budget)"]);
    expect(ctx.db).toBe(t.db);
  });

  it("holds one patch to its own share, however few queries the write has used: a retry and a review need the rest", async () => {
    const within = ctxAfter(0);
    await write(within, reads(within, 16));
    expect(logged).toEqual([]);
    const over = ctxAfter(0);
    await write(over, reads(over, 17));
    expect(logged).toEqual(["write: snapshot patch declined (status, PatchDeclined: budget)"]);
  });

  it("counts a batch as one query, as D1 does", async () => {
    const ctx = ctxAfter(30);
    await write(ctx, async () => {
      await ctx.db.batch(Array.from({ length: 20 }, () => ctx.db.prepare("SELECT 1")));
      return [];
    });
    expect(logged).toEqual([]);
  });

  it("prepares one patch a request: a retry commits without one", async () => {
    const ctx = ctxAfter(0);
    let prepared = 0;
    const patch: Patch = async () => (prepared++, []);
    await write(ctx, patch);
    await write(ctx, patch);
    expect(prepared).toBe(1);
    expect(logged).toEqual(["write: snapshot patch declined (status, retry)"]);
  });
});

describe("a write that names the audience its form showed", () => {
  beforeEach(async () => {
    await seed();
    await ok(await propose({ bylaws: say("One.", "Uno.") })); // #1 A
    await prime();
  });
  const shown = { expectedVisibility: "private" };
  const open = () => t.db.prepare("UPDATE instance_settings SET visibility = 'public', data_version = data_version + 1").run();
  const rows = async () =>
    (await t.db
      .prepare(
        "SELECT (SELECT count(*) FROM proposals) AS p, (SELECT count(*) FROM proposal_revisions) AS r, (SELECT count(*) FROM comments) AS c",
      )
      .first())!;
  const base = () => sha(BASE);
  const text = BASE.replace("One.", "Eins.");
  const sends = [
    ["a comment", "/api/comment", LEE, async () => ({ number: 1, body: "Said so." })],
    ["a proposal", "/api/propose", LEE, async () => ({ ...draftBody("New"), changes: [{ doc: "bylaws", baseSha: await base(), text }] })],
    [
      "a minority report",
      "/api/propose",
      LEE,
      async () => {
        await ok(await consider(1));
        await ok(await decide(1, "rejected"));
        return { ...draftBody("We differ"), changes: [], minorityFor: "A" };
      },
    ],
    [
      "an edit",
      "/api/proposal/1/edit",
      PAT,
      async () => ({ ...draftBody("New"), expectedRev: 1, changes: [{ doc: "bylaws", baseSha: await base(), text }] }),
    ],
    [
      "agreed wording",
      "/api/proposal/1/agree",
      CHAIR,
      async () => ({ expectedRev: 1, changes: [{ doc: "bylaws", baseSha: await base(), text }] }),
    ],
  ] as const;

  it.each(sends)("saves %s while that is still who can read", async (_, path, as, body) => {
    await ok(await call(path, { set: SET, ...(await body()), ...shown }, as));
  });

  it.each(sends)("refuses %s, storing nothing, once somebody else can read it", async (_, path, as, body) => {
    const sent = await body();
    await open();
    const before = await rows();
    const res = await call(path, { set: SET, ...sent, ...shown }, as);
    expect([res.status, await json(res)]).toEqual([409, { error: "visibility-changed" }]);
    expect(await rows()).toEqual(before);
  });

  it.each(sends)("stores nothing of %s when that changes between the check and the save", async (_, path, as, body) => {
    const sent = await body();
    const before = await rows();
    const db = afterRead("SELECT visibility FROM instance_settings WHERE id = 1", open);
    const res = await call(path, { set: SET, ...sent, ...shown }, as, deps({ db }));
    expect([res.status, await json(res)]).toEqual([409, { error: "visibility-changed" }]);
    expect(await rows()).toEqual(before);
  });
});

describe("reading the stored body", () => {
  beforeEach(async () => {
    await seed();
    await ok(await propose({ bylaws: say("One.", "Uno.") }));
  });
  const counting = () => {
    const n = { builds: 0 };
    const db: D1 = {
      prepare: (sql) => (sql.includes("config_json FROM sets ORDER BY") && n.builds++, t.db.prepare(sql)),
      batch: (s) => t.db.batch(s),
    };
    return { db, n };
  };

  it("assembles once, logs it, then serves the stored body as of each read", async () => {
    const { db, n } = counting();
    const first = (await (await read({ db, now: () => "2026-11-17T01:00:00Z" })).json()) as Snapshot;
    const second = (await (await read({ db, now: () => "2026-11-17T02:00:00Z" })).json()) as Snapshot;
    expect(n.builds).toBe(1);
    expect(logged.filter((m) => m === "read: stored snapshot stale, assembled")).toHaveLength(1);
    expect(second).toEqual({ ...first, generatedAt: "2026-11-17T02:00:00Z" });
    expect(second).toEqual(await fresh("2026-11-17T02:00:00Z"));
  });

  it("is rewritten by one reader only: a second that assembled the same version changes neither it nor its paths", async () => {
    await read();
    const row = (await t.db
      .prepare("SELECT engine, revision, visibility, body FROM snapshot_body")
      .first<{ engine: string; revision: number; visibility: "private"; body: string }>())!;
    await t.db.prepare("UPDATE snapshot_paths SET path = 'kept'").run();
    const paths = async () => (await t.db.prepare("SELECT path FROM snapshot_paths").all<{ path: string }>()).results.map((r) => r.path);
    await storeSnapshot(t.db, row.engine, row.body, row.revision, row.visibility);
    expect(await paths()).toEqual(["kept"]);
    await storeSnapshot(t.db, "another", row.body, row.revision, row.visibility);
    expect(await paths()).toEqual(["$.sets[1].proposals[0]"]);
    expect((await held())!.revision).toBe(row.revision);
  });

  it("refuses a removed member who still holds the current validator", async () => {
    const tag = (await read()).headers.get("etag")!;
    expect((await read({}, PAT, { "if-none-match": tag })).status).toBe(304);
    await t.db
      .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
      .bind(await fingerprint(PAT, KEY))
      .run();
    await t.db
      .prepare("DELETE FROM members WHERE fingerprint = ?")
      .bind(await fingerprint(PAT, KEY))
      .run();
    expect((await read({}, PAT, { "if-none-match": tag })).status).toBe(403);
    expect((await read({}, PAT)).status).toBe(403);
  });

  it("serves a redacted instance from the stored body, redacted, and closes with the visibility, with or without a version bump", async () => {
    const set = (v: string) => t.db.prepare("UPDATE instance_settings SET visibility = ?, data_version = data_version + 1").bind(v).run();
    await set("redacted");
    await read({}, null);
    const { db, n } = counting();
    const open = (await (await read({ db }, null)).json()) as Snapshot;
    expect(n.builds).toBe(0);
    expect(open).toEqual(JSON.parse(JSON.stringify(redactSnapshot(await fresh(open.generatedAt)))));
    expect(JSON.stringify(open)).not.toContain("Pat Member");
    // The stored body stays the full record.
    expect((await held())!.body).toContain("Pat Member");
    await set("public");
    expect(await (await read({}, null)).text()).toContain("Pat Member");
    await set("private");
    expect((await read({}, null)).status).toBe(401);
    // A visibility changed behind the Worker's back is not served from a body built under the old one.
    await read();
    await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
    expect(await (await read({}, null)).text()).not.toContain("Pat Member");
  });

  const LATER = "2026-11-17T03:00:00Z";
  const request = (method: "GET" | "HEAD", who: string | null, over: Partial<ReadDeps>, headers: Record<string, string> = {}) =>
    handleRead(
      new Request(`${ORIGIN}/api/snapshot`, { method, headers: { ...(who && { "x-email": who }), ...headers } }),
      readDeps({ now: () => LATER, ...(who === null && { verify: async () => new Response(null, { status: 401 }) }), ...over }),
    ) as Promise<Response>;
  const visibility = (v: string) =>
    t.db.prepare("UPDATE instance_settings SET visibility = ?, data_version = data_version + 1").bind(v).run();

  it.each(["private", "public", "redacted"] as const)(
    "answers GET, HEAD and conditional reads of a %s instance from the stored body, signed in or not",
    async (v) => {
      await visibility(v);
      await read();
      const full = await fresh(LATER);
      const expected = JSON.parse(JSON.stringify(v === "redacted" ? redactSnapshot(full) : full)) as Snapshot;
      const { db, n } = counting();
      for (const who of [PAT, null]) {
        const got = await request("GET", who, { db });
        const head = await request("HEAD", who, { db });
        expect(await head.text()).toBe("");
        if (v === "private" && who === null) {
          const tag = (await request("GET", PAT, { db })).headers.get("etag")!;
          expect([got.status, head.status, (await request("GET", null, { db }, { "if-none-match": tag })).status]).toEqual([401, 401, 401]);
          continue;
        }
        expect([got.status, head.status]).toEqual([200, 200]);
        expect(await got.json()).toEqual(expected);
        expect(got.headers.get("cache-control")).toBe(v === "private" ? "private, no-store" : "no-cache");
        const tag = got.headers.get("etag")!;
        expect(head.headers.get("etag")).toBe(tag);
        const again = await request("GET", who, { db }, { "if-none-match": tag });
        expect([again.status, await again.text()]).toEqual([304, ""]);
      }
      expect(n.builds).toBe(0);
    },
  );

  it.each(["public", "redacted"] as const)(
    "files what it serves from the stored body of a %s instance in the edge cache with the edge's own headers",
    async (v) => {
      await visibility(v);
      await read();
      const c = fakeCache();
      const { db, n } = counting();
      const res = await request("GET", null, { db, cache: c.cache });
      const [kept] = [...c.store.values()];
      expect(n.builds).toBe(0);
      expect(kept!.body).toBe(await res.text());
      expect(kept!.headers.get("cache-control")).toMatch(/^public, s-maxage=\d+$/);
      expect(kept!.headers.get("etag")).toBe(res.headers.get("etag"));
      expect(kept!.body.includes("Pat Member")).toBe(v === "public");
    },
  );

  it("never opens on a stored public body for an unknown visibility or without settings", async () => {
    await visibility("public");
    await read();
    const unknown: D1 = {
      prepare: (sql) =>
        t.db.prepare(
          sql.replace(
            "SELECT data_version, visibility FROM instance_settings",
            "SELECT data_version, 'secret' AS visibility FROM instance_settings",
          ),
        ),
      batch: (s) => t.db.batch(s),
    };
    expect((await request("GET", null, { db: unknown })).status).toBe(401);
    await t.db.prepare("DELETE FROM instance_settings").run();
    for (const who of [PAT, null]) expect((await request("GET", who, {})).status).toBe(503);
  });

  it("an instance closing with the body still at the public revision serves members only, uncached", async () => {
    await visibility("public");
    await read({}, null);
    await visibility("private");
    expect((await request("GET", null, {})).status).toBe(401);
    const res = await request("GET", PAT, {});
    expect([res.status, res.headers.get("cache-control")]).toEqual([200, "private, no-store"]);
    expect((await expectCurrent()).visibility).toBe("private");
  });

  it.each(["with", "without"])(
    "refuses an anonymous read the instance closes under, %s a version bump, though a public body is stored",
    async (bump) => {
      await visibility("public");
      await read({}, null);
      const c = fakeCache();
      const db = afterRead("SELECT data_version, visibility FROM instance_settings", () =>
        t.db
          .prepare(`UPDATE instance_settings SET visibility = 'private'${bump === "with" ? ", data_version = data_version + 1" : ""}`)
          .run(),
      );
      const res = await request("GET", null, { db, cache: c.cache });
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain("Pat Member");
      expect(c.log.puts).toBe(0);
    },
  );

  it("neither stores nor serves a body while the engine version is unset", async () => {
    await read({ engine: "0.0.0-local" });
    expect(await held()).toBeNull();
    await ok(await call("/api/comment", { set: SET, number: 1, body: "x" }, LEE, deps({ engine: "0.0.0-local" })));
    const { db, n } = counting();
    await read({ db, engine: "0.0.0-local" });
    await read({ db, engine: "0.0.0-local" });
    expect(n.builds).toBe(2);
  });

  it("keeps a body to the engine that built it: another assembles, and its writes do not patch the old one", async () => {
    await read({ engine: "engine-a" });
    const { db, n } = counting();
    await read({ db, engine: "engine-b" });
    expect(n.builds).toBe(1);
    await read({ engine: "engine-a" });
    await ok(await call("/api/comment", { set: SET, number: 1, body: "x" }, LEE, deps({ engine: "engine-b" })));
    await expectStale();
  });

  it("an admin's delete-set leaves the body stale, and the next read serves and stores a body without that set", async () => {
    await read({ engine: "engine-a" });
    expect((await held())!.body).toContain('"id":"other"');
    await t.db.prepare("DELETE FROM member_roles WHERE set_id = 'other'").run();
    await ok(
      await call("/api/admin/delete-set", { set: "other", expectedDataVersion: await version() }, ADMIN, deps({ engine: "engine-a" })),
    );
    await expectStale();
    const res = await read({ engine: "engine-a" });
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('"id":"other"');
    await expectCurrent();
    expect((await held())!.body).not.toContain('"id":"other"');
  });

  it("does not store a body too large for a D1 row; reads assemble and writes still save", async () => {
    const big = "x".repeat(20_000);
    for (let i = 0; i < Math.ceil(MAX_BODY / 20_000) + 1; i++) await addComment(t.db, { proposal: "A", body: big });
    const res = await read();
    expect(res.status).toBe(200);
    expect((await res.text()).length).toBeGreaterThan(MAX_BODY);
    expect(await held()).toBeNull();
    await ok(await comment(1));
  });
});

// A seeded walk over the writes of a meeting and the writes around them: after every patched write the body must equal the assembler.
describe("a random sequence of writes", () => {
  const rng = (seedValue: number) => () => (seedValue = (seedValue * 48271) % 2147483647) / 2147483647;
  it.each([1, 2, 3, 4])(
    "stays equal to the assembler after every write (seed %i)",
    async (start) => {
      await seed();
      await ok(await propose({ bylaws: say("One.", "Uno.") }));
      await prime();
      const next = rng(start * 7919);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!;
      let counter = 100;
      /** Changes one sentence, adds one or drops one; the document's headings and blank lines stay. */
      const mutate = (text: string) => {
        const lines = splitlines(text);
        const sentences = lines.map((l, i) => (l && !l.startsWith("#") ? i : -1)).filter((i) => i >= 0);
        const at = pick(sentences);
        const kind = next();
        if (kind < 0.15) lines.splice(at + 1, 0, `New ${counter++}.`);
        else if (kind < 0.25 && sentences.length > 3) lines.splice(at, 1);
        else lines[at] = kind < 0.4 ? pick(["One.", "Two.", "Three."]) : `Sentence ${counter++}.`;
        return lines.join("\n") + "\n";
      };
      const someEdits = (): Edits =>
        next() < 0.7 ? { bylaws: mutate } : next() < 0.5 ? { rules: mutate } : { bylaws: mutate, rules: mutate };
      const done: Record<string, number> = {};
      let suggestion = 1;
      for (let step = 0; step < 90; step++) {
        const all = (
          await t.db
            .prepare(
              "SELECT number, id, parent_id, state, lock_state, current_rev FROM proposals WHERE set_id = ? AND number IS NOT NULL ORDER BY number",
            )
            .bind(SET)
            .all<{ number: number; id: string; parent_id: string | null; state: string; lock_state: string; current_rev: number }>()
        ).results;
        const p = pick(all);
        const depth = (x: { parent_id: string | null }): number =>
          x.parent_id === null ? 0 : 1 + depth(all.find((q) => q.id === x.parent_id)!);
        const op = pick([
          "comment",
          "comment",
          "propose",
          "amend",
          "amend",
          "amend",
          "edit",
          "edit",
          "edit",
          "edit",
          "title",
          "status",
          "consider",
          "consider",
          "release",
          "decide",
          "decide",
          "reconsider",
          "placement",
          "agree",
          "suggest",
          "offer",
          "offer",
          "rationale",
          "rationale",
          "elsewhere",
          "emptied",
          "idea",
          "adopt",
          "withdraw",
          "fold",
          "update",
        ]);
        let from = logged.length;
        const declined = () => logged.slice(from).some((m) => m.endsWith("PatchDeclined: accepted rationale)"));
        let res: Response | undefined;
        let patch = true;
        if (op === "comment") res = await comment(p.number, next() < 0.5 ? { quote: "q" } : {});
        else if (op === "propose" && all.length < 14)
          res = await propose(someEdits(), undefined, next() < 0.4 ? { condition: `If #${p.number} passes`, alternatives: [p.id] } : {});
        else if (op === "amend" && all.length < 14 && depth(p) < 2) res = await propose(someEdits(), p.number);
        else if (op === "edit") res = await edit(p.number, someEdits());
        else if (op === "title") res = await edit(p.number, {}, { title: `Title ${counter++}` });
        else if (op === "status") res = await status(p.number, { event: "status", status: p.parent_id ? "pending" : "discussing" });
        else if (op === "consider") res = await consider(p.number, next() < 0.5 ? { note: "Agreed" } : {});
        else if (op === "release") res = await release(p.number);
        else if (op === "decide") res = await decide(p.number, p.parent_id ? "adopted" : pick(["recommended", "rejected"]));
        else if (op === "reconsider")
          res = await status(p.number, { event: "status", reconsidersEventId: (await standing(p.number)) ?? 1, note: "Again" });
        else if (op === "placement") {
          const latest = (await t.db
            .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM status_events WHERE target_event_id = ? AND event_kind = 'placement'")
            .bind((await standing(p.number)) ?? 0)
            .first<{ id: number }>())!.id;
          res = await call(
            `/api/proposal/${p.number}/placement`,
            {
              set: SET,
              decision: (await standing(p.number)) ?? 1,
              expectedRev: p.current_rev,
              expected: latest,
              question: "Reserve?",
              placement: pick(["reserve", "primary", "cut"]),
              carried: next() < 0.7,
              consensus: true,
            },
            CHAIR,
          );
        } else if (op === "agree" && (await own(p.id)).length) res = await agree(p.number, { bylaws: mutate, rules: mutate });
        else if (op === "suggest") {
          const id = uuid(1000 + suggestion++);
          const sent = await suggest(p.number, id, `Suggested ${counter++}.`).catch(() => undefined);
          if (sent?.status === 201) {
            await expectCurrent();
            res = await review(p.number, id, next() < 0.7 ? "accept" : "dismiss");
          }
        } else if (op === "offer" && p.state === "open" && all.length < 14 && depth(p) < 2) {
          // A suggestion on wording under consideration, offered as an amendment of it.
          if (p.lock_state !== "considering" && (await consider(p.number)).status !== 201) continue;
          await (declined() ? rebuild() : expectCurrent());
          from = logged.length;
          const mine = (await own(p.id)).find((c) => c.docId === "bylaws")?.text;
          const wording = mine ?? (await textsFor(p.id)).text.get("bylaws")!;
          const lines = splitlines(wording);
          const at = pick(lines.map((l, i) => (l && !l.startsWith("#") ? i : -1)).filter((i) => i >= 0));
          const id = uuid(3000 + suggestion++);
          const baseSha = await sha(wording);
          const range = { docId: "bylaws", sha: baseSha, start: at, end: at + 1 };
          const words = `Offered ${counter++}.`;
          const sent = await call(
            "/api/wording-suggestions",
            {
              set: SET,
              target: { number: p.number },
              suggestionId: id,
              sourceRev: (await proposal(p.number)).current_rev,
              range,
              replacement: words,
            },
            LEE,
          );
          if (sent.status !== 201) continue;
          await expectCurrent();
          lines[at] = words;
          res = await call(
            "/api/propose",
            {
              ...draftBody("Offered"),
              parent: p.number,
              suggestionOffer: { suggestionId: id, expectedRev: (await proposal(p.number)).current_rev, range },
              changes: [{ doc: "bylaws", baseSha, text: lines.join("\n") + "\n" }],
            },
            PAT,
          );
        } else if (op === "rationale") {
          // Submitted after a vote (committee-only), then accepted (not patched); a later status on that item declines its patch.
          const decided = all.find((q) => q.parent_id === null && q.state === "open" && q.lock_state === "decided");
          if (!decided) continue;
          const decision = await standing(decided.number);
          const voted = (await t.db
            .prepare("SELECT bound_rev FROM status_events WHERE id = ?")
            .bind(decision)
            .first<{ bound_rev: number }>())!.bound_rev;
          const latest = (await t.db
            .prepare("SELECT COALESCE(MAX(id), 0) AS id FROM report_rationales WHERE decision_id = ? AND accepted_at IS NOT NULL")
            .bind(decision)
            .first<{ id: number }>())!.id;
          const sent = await call(
            `/api/proposal/${decided.number}/rationale`,
            { set: SET, decision, revision: voted, heading: "Justification", expected: latest, text: `Because ${counter++}.` },
            LEE,
          );
          if (sent.status !== 201) continue;
          await expectCurrent();
          patch = false;
          res = await call(
            `/api/proposal/${decided.number}/rationale/accept`,
            { set: SET, id: (await json(sent))["id"], decision, revision: voted },
            CHAIR,
          );
          if (res.status === 201 && next() < 0.7) {
            await rebuild();
            done[op] = (done[op] ?? 0) + 1;
            res = await status(decided.number, { event: "status", reconsidersEventId: decision, note: "With reasons given" });
            patch = true;
          }
        } else if (op === "elsewhere") {
          const there = await t.db
            .prepare("SELECT number FROM proposals WHERE set_id = 'other' ORDER BY number DESC")
            .first<{ number: number }>();
          res =
            there && next() < 0.5
              ? await call("/api/comment", { set: "other", number: there.number, body: "There." }, PAT)
              : await call(
                  "/api/propose",
                  {
                    set: "other",
                    title: "House",
                    sections: [],
                    changes: [{ doc: "house", baseSha: await sha(HOUSE), text: HOUSE.replace("Rule.", `Rule ${counter++}.`) }],
                  },
                  PAT,
                );
        } else if (op === "emptied" && p.parent_id !== null && next() < 0.3) {
          // Reachable only by restore or hand edit: an amendment that changes nothing of its own.
          await t.db
            .prepare("UPDATE proposal_revisions SET changes_json = '[]' WHERE set_id = ? AND proposal_id = ? AND rev = ?")
            .bind(SET, p.id, p.current_rev)
            .run();
          await t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1").run();
          await rebuild();
          done[op] = (done[op] ?? 0) + 1;
        } else if (op === "idea") {
          const id = uuid(2000 + suggestion++);
          const adopted = (await textsFor(null)).text.get("bylaws")!;
          res = await call(
            "/api/passage-ideas",
            { set: SET, ideaId: id, anchor: { docId: "bylaws", sha: await sha(adopted), start: 4, end: 5 }, title: "Idea", question: "?" },
            PAT,
          );
          if (res.status === 201 && all.length < 14) {
            await expectCurrent();
            await patched(async () =>
              call(
                `/api/passage-ideas/${id}/edit`,
                { ...draftBody("Idea"), expectedRev: 1, changes: await changes(null, { bylaws: mutate }) },
                PAT,
              ),
            );
            res = await call(`/api/passage-ideas/${id}/file`, { set: SET, expectedRev: 2, expectedVisibility: "private" }, PAT);
          }
        } else if (op === "adopt" && next() < 0.4) {
          await adopt(mutate((await textsFor(null)).text.get("bylaws")!));
          await rebuild();
          done[op] = (done[op] ?? 0) + 1;
        } else if (op === "withdraw") {
          patch = false;
          res = await call(
            `/api/proposal/${p.number}/withdraw`,
            { set: SET, expectedRev: p.current_rev, action: p.state === "withdrawn" ? "restore" : "withdraw", note: "n" },
            CHAIR,
          );
        } else if (op === "fold") {
          patch = false;
          res = await call(`/api/proposal/${p.number}/fold`, { set: SET, expectedRev: p.current_rev }, CHAIR);
        } else if (op === "update") {
          patch = false;
          res = await call(`/api/proposal/${p.number}/rebase`, { set: SET, expectedRev: p.current_rev }, CHAIR);
        }
        if (!res) continue;
        if (res.status !== 201) {
          expect(res.status, `${op} ${await res.clone().text()}`).toBeLessThan(500);
          await expectCurrent();
          continue;
        }
        done[op] = (done[op] ?? 0) + 1;
        if (patch && !declined()) {
          expect((await held())!.revision, `step ${step}: ${op} on #${p.number} was not patched; ${logged.join(" | ")}`).toBe(
            await version(),
          );
          await expectCurrent().catch((e: unknown) => {
            throw new Error(`step ${step}: ${op} on #${p.number}: ${e instanceof Error ? e.message : String(e)}`);
          });
        } else await rebuild();
      }
      // The walk is only a check if the writes it exists for happened.
      for (const op of ["comment", "amend", "edit"]) expect(done[op], `${op} in ${JSON.stringify(done)}`).toBeGreaterThan(0);
    },
    60_000,
  );
});
