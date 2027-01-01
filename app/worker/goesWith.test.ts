// POST /api/proposal/<n>/goes-with (SPEC §5, §10, §20): who may tie proposals that go together and take one out, what is refused, what
// the history keeps, the writes that must not break a group afterwards, and what lands between a check and its commit.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, afterBatch, json, writeKit } from "./testkit";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const CHAIR = "chair@example.org";
const PAT = "pat@example.org"; // wrote A
const LEE = "lee@example.org"; // wrote B
const SAM = "sam@example.org"; // wrote every other one
const NINA = "nina@example.org"; // nonvoting
const ALT = "alt@example.org";
const OUTSIDER = "else@example.org"; // chair of the other set
const { call, deps, afterRead } = writeKit(() => t.db);
const SET = "birthday-party";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";

const run = (sql: string, ...v: unknown[]) =>
  t.db
    .prepare(sql)
    .bind(...v)
    .run();
const one = (sql: string, ...v: unknown[]) =>
  t.db
    .prepare(sql)
    .bind(...v)
    .first<Record<string, unknown>>();
const all = async (sql: string) => (await t.db.prepare(sql).all<Record<string, unknown>>()).results;
const code = async (res: Response) => [res.status, (await json(res))["error"]];

/** Proposals 1 to 5 are A to E; 6 is the amendment A.a1. */
const IDS = ["", "A", "B", "C", "D", "E", "A.a1"];

/** What each proposal goes with, as the snapshot serves it; those that go with nothing are left out. */
const companions = async (): Promise<Record<string, string[]>> =>
  Object.fromEntries((await assembleSnapshot(t.db)).sets[0]!.proposals.flatMap((p) => (p.goesWith ? [[p.id, p.goesWith]] : [])));
const events = async () =>
  (await all(
    "SELECT proposal_id AS id, note, recorder_name AS by FROM status_events WHERE event_kind = 'goes-with' ORDER BY status_events.id",
  )) as Array<{
    id: string;
    note: string;
    by: string;
  }>;
/** What a reader who has seen everything sends: the newest change of what either goes with. */
const seenOf = async (...ids: string[]) =>
  Number(
    (await one(
      "SELECT COALESCE(MAX(id), 0) AS n FROM status_events WHERE event_kind = 'goes-with' AND proposal_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(ids),
    ))!["n"],
  );
const groups = () => all("SELECT id, group_id FROM proposals WHERE group_id IS NOT NULL ORDER BY number");
const post = (n: number, body: Record<string, unknown>, as = CHAIR, d = deps()) =>
  call(`/api/proposal/${n}/goes-with`, { set: SET, ...body }, as, d);
const tie = async (n: number, add: string, as = CHAIR, d = deps()) => post(n, { add, seen: await seenOf(IDS[n]!, add) }, as, d);
const leave = async (n: number, as = CHAIR, d = deps()) => post(n, { remove: true, seen: await seenOf(IDS[n]!) }, as, d);
const tied = async (n: number, add: string, as = CHAIR) => expect((await tie(n, add, as)).status).toBe(201);

const propose = async (id: string, number: number, author: string, over: Record<string, unknown> = {}) => {
  await addProposal(t.db, { id, number, changes: { bylaws: BASE.replace("One.", `One, says ${id}.`) }, ...over });
  await run("UPDATE proposals SET proposer_fingerprint = ? WHERE set_id = ? AND id = ?", await fingerprint(author, KEY), SET, id);
};
const decide = (id: string) =>
  run("UPDATE proposals SET status_id = 'recommended', lock_state = 'decided' WHERE set_id = ? AND id = ?", SET, id);
const declared = (id: string, forId: string) =>
  run("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES (?, ?, ?, 'now')", SET, id, forId);

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, SET, {
    statuses: [
      { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
      { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
      { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
      { id: "not-recommended", label: "Not recommended", applies_to: ["proposal"], decided: true, roles: ["chair"] },
    ],
    documents: [{ id: "bylaws", file: "bylaws.md", title: "Bylaws" }],
  });
  await addSet(t.db, "other", {}, 1);
  await setDocument(t.db, SET, "bylaws", BASE);
  for (const [email, name, roles] of [
    [CHAIR, "Chris Chair", { [SET]: "chair" }],
    [PAT, "Pat Member", { [SET]: "member" }],
    [LEE, "Lee Member", { [SET]: "member" }],
    [SAM, "Sam Member", { [SET]: "member" }],
    [NINA, "Nina Nonvoting", { [SET]: "nonvoting" }],
    [ALT, "Alex Alt", { [SET]: "alternate" }],
    [OUTSIDER, "Elsewhere Chair", { other: "chair" }],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles });
  await propose("A", 1, PAT);
  await propose("B", 2, LEE);
  for (const [i, id] of ["C", "D", "E"].entries()) await propose(id, 3 + i, SAM);
  await propose("A.a1", 6, PAT, { parent: "A" });
});

describe("tying", () => {
  it("ties two, says so at each of them, and serves each one the other", async () => {
    const res = await tie(2, "A");
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, id: "B", number: 2, goesWith: ["A"], dataVersion: expect.any(Number) as number });
    expect(await companions()).toEqual({ A: ["B"], B: ["A"] });
    expect(await events()).toEqual([
      { id: "A", note: "Now with #B", by: "Chris Chair" },
      { id: "B", note: "Now with #A", by: "Chris Chair" },
    ]);
    expect(await one("SELECT status_id, recorded_date, created_at FROM status_events WHERE proposal_id = 'A'")).toEqual({
      status_id: "proposed",
      recorded_date: "2026-11-17",
      created_at: "2026-11-17T09:00:00Z",
    });
  });

  it("joins one to a group, from either side", async () => {
    await tied(1, "B");
    await tied(3, "A");
    await tied(1, "D");
    expect(await companions()).toEqual({ A: ["B", "C", "D"], B: ["A", "C", "D"], C: ["A", "B", "D"], D: ["A", "B", "C"] });
    expect((await groups()).map((g) => g["group_id"])).toEqual([1, 1, 1, 1]);
    // The last change reached everyone, in number order.
    expect((await events()).slice(-4).map((e) => [e.id, e.note])).toEqual([
      ["A", "Now with #B, #C and #D"],
      ["B", "Now with #A, #C and #D"],
      ["C", "Now with #A, #B and #D"],
      ["D", "Now with #A, #B and #C"],
    ]);
  });

  it("merges two groups into one", async () => {
    await tied(1, "B");
    await tied(3, "D");
    const before = (await events()).length;
    const res = await tie(3, "B");
    expect((await json(res))["goesWith"]).toEqual(["A", "B", "D"]);
    expect(Object.keys(await companions())).toEqual(["A", "B", "C", "D"]);
    expect(new Set((await groups()).map((g) => g["group_id"])).size).toBe(1);
    expect((await events()).slice(before).map((e) => e.id)).toEqual(["A", "B", "C", "D"]);
  });

  it("gives a new group a number no other has", async () => {
    await tied(1, "B");
    await tied(3, "D");
    expect((await groups()).map((g) => [g["id"], g["group_id"]])).toEqual([
      ["A", 1],
      ["B", 1],
      ["C", 2],
      ["D", 2],
    ]);
  });

  it("writes nothing for a tie that already stands, whatever the sender had seen", async () => {
    await tied(1, "B");
    const [n, v] = [await events(), await one("SELECT data_version AS v FROM instance_settings")];
    const res = await post(2, { add: "A", seen: 0 }); // the resend after a lost answer
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ id: "B", number: 2, goesWith: ["A"] });
    expect([await events(), await one("SELECT data_version AS v FROM instance_settings")]).toEqual([n, v]);
  });

  it("refuses a tie resent after it was taken apart again", async () => {
    const seen = await seenOf("A", "B");
    await tied(1, "B");
    expect((await leave(1)).status).toBe(201);
    expect(await code(await post(1, { add: "B", seen }))).toEqual([409, "tie-changed"]);
    expect(await companions()).toEqual({});
  });

  it("refuses one whose sender has not seen another join, on either side", async () => {
    await tied(1, "B");
    const seen = await seenOf("A", "C");
    await tied(2, "D");
    expect(await code(await post(1, { add: "C", seen }))).toEqual([409, "tie-changed"]);
    expect(await code(await post(3, { add: "A", seen }))).toEqual([409, "tie-changed"]);
    expect(await companions()).toMatchObject({ A: ["B", "D"] });
  });

  it("is the chair's or either author's, and nobody else's", async () => {
    for (const as of [SAM, NINA, ALT, OUTSIDER, "stranger@example.org"]) expect((await tie(1, "B", as)).status).toBe(403);
    expect(await companions()).toEqual({});
    await tied(1, "B", PAT);
    await tied(3, "D", SAM);
    await run("DELETE FROM status_events WHERE event_kind = 'goes-with'");
    await run("UPDATE proposals SET group_id = NULL");
    await tied(1, "B", LEE); // the author of the one added
    await tied(3, "D", CHAIR);
    // The author of one member, but of neither of the two named.
    expect((await tie(4, "E", PAT)).status).toBe(403);
    // A nonvoting or alternate author has no say.
    await run("UPDATE member_roles SET role = 'nonvoting' WHERE fingerprint = ?", await fingerprint(PAT, KEY));
    expect((await tie(1, "C", PAT)).status).toBe(403);
  });

  it("answers not-found for a proposal or a partner that is not a filed one of the set, saying nothing of unfiled ideas", async () => {
    expect(await code(await post(9, { add: "A", seen: 0 }))).toEqual([404, "not-found"]);
    expect(await code(await post(1, { add: "Z", seen: 0 }, SAM))).toEqual([404, "not-found"]);
    // An unfiled idea's id is not of a proposal id's form: refused as any such string is, there or not, so nothing is said of ideas.
    for (const add of ["~idea", "~none"]) expect(await code(await post(1, { add, seen: 0 }))).toEqual([400, "bad-request"]);
    expect(await code(await call("/api/proposal/1/goes-with", { set: "other", add: "B", seen: 0 }, OUTSIDER))).toEqual([404, "not-found"]);
    expect(await code(await post(1, { add: "A", seen: 0 }))).toEqual([400, "bad-request"]);
  });

  it("refuses a body that asks for neither, both or something else", async () => {
    for (const body of [
      { seen: 0 },
      { add: "B", remove: true, seen: 0 },
      { add: "B" },
      { add: "B", seen: -1 },
      { add: "B", seen: "0" },
      { add: 2, seen: 0 },
      { add: "a b", seen: 0 },
      { remove: false, seen: 0 },
      { remove: "yes", seen: 0 },
      { add: "B", seen: 0, was: [] },
    ])
      expect(await code(await post(1, body)), JSON.stringify(body)).toEqual([400, "bad-request"]);
  });

  it("refuses an amendment, a declared report and one withdrawn or closed", async () => {
    await declared("C", "D");
    await run("UPDATE proposals SET state = 'withdrawn' WHERE id = 'E'");
    expect(await code(await tie(6, "B"))).toEqual([409, "bad-tie"]);
    expect(await code(await tie(1, "A.a1"))).toEqual([409, "bad-tie"]);
    expect(await code(await tie(3, "B"))).toEqual([409, "bad-tie"]);
    expect(await code(await tie(1, "C"))).toEqual([409, "bad-tie"]);
    expect(await code(await tie(1, "E"))).toEqual([409, "bad-tie"]);
    expect(await code(await tie(5, "A"))).toEqual([409, "closed"]);
    await run("UPDATE proposals SET state = 'cycle-closed' WHERE id = 'E'");
    expect(await code(await tie(1, "E"))).toEqual([409, "bad-tie"]);
    expect(await code(await tie(5, "A"))).toEqual([409, "closed"]);
    expect(await companions()).toEqual({});
  });

  it("refuses two competing versions in one group, whichever names the other and however they would meet", async () => {
    await propose("B", 2, LEE, { rev: 2, alternatives: ["C"] });
    expect(await code(await tie(2, "C"))).toEqual([409, "competing-tie"]);
    expect(await code(await tie(3, "B"))).toEqual([409, "competing-tie"]);
    await tied(1, "B");
    await tied(3, "D");
    expect(await code(await tie(4, "A"))).toEqual([409, "competing-tie"]);
    expect(await companions()).toEqual({ A: ["B"], B: ["A"], C: ["D"], D: ["C"] });
  });

  it("holds twenty, withdrawn ones counted", async () => {
    for (let n = 7; n <= 22; n++) {
      await propose(`P${n}`, n, SAM);
      IDS[n] = `P${n}`;
    }
    const rest = ["B", "C", "D", "E", ...Array.from({ length: 15 }, (_, i) => `P${i + 7}`)];
    for (const id of rest) await tied(1, id);
    expect((await groups()).length).toBe(20);
    await run("UPDATE proposals SET state = 'withdrawn' WHERE id = 'B'");
    expect(await code(await tie(1, "P22"))).toEqual([409, "group-full"]);
    expect((await leave(3)).status).toBe(201);
    await tied(1, "P22");
  });

  it("is still open after a decision, and refused once the cycle is closed", async () => {
    await decide("A");
    await decide("B");
    await tied(1, "B");
    expect(await one("SELECT status_id FROM status_events WHERE proposal_id = 'A' AND event_kind = 'goes-with'")).toEqual({
      status_id: "recommended",
    });
    await run("UPDATE proposals SET state = 'cycle-closed' WHERE id = 'B'");
    expect(await code(await tie(1, "C"))).toEqual([409, "closed"]);
    expect(await code(await tie(3, "A"))).toEqual([409, "closed"]);
    expect(await code(await leave(1))).toEqual([409, "closed"]);
    expect(await companions()).toEqual({ A: ["B"], B: ["A"] });
  });

  it("keeps a withdrawn member, which can still be taken out", async () => {
    await tied(1, "B");
    await tied(1, "C");
    expect((await call("/api/proposal/2/withdraw", { set: SET, expectedRev: 1, action: "withdraw" }, LEE)).status).toBe(201);
    expect(await companions()).toMatchObject({ A: ["B", "C"], B: ["A", "C"] });
    expect((await leave(2, LEE)).status).toBe(201);
    expect(await companions()).toEqual({ A: ["C"], C: ["A"] });
  });

  it("leaves the stored history of a rationale alone: one supplied before a tie is still accepted", async () => {
    const decided = await call(
      "/api/status",
      { set: SET, number: 1, event: "status", status: "recommended", expectedRev: 1, tally: { yes: 3, no: 0, abstain: 0 } },
      CHAIR,
    );
    const decision = (await json(decided))["event"] as number;
    const config = await one("SELECT config_json AS c FROM sets WHERE id = ?", SET);
    await run(
      "UPDATE sets SET config_json = ? WHERE id = ?",
      JSON.stringify({ ...(JSON.parse(String(config!["c"])) as object), template: [{ heading: "Justification", role: "rationale" }] }),
      SET,
    );
    const supplied = await call(
      "/api/proposal/1/rationale",
      { set: SET, decision, revision: 1, heading: "Justification", expected: 0, text: "Because." },
      SAM,
    );
    const id = (await json(supplied))["id"];
    await tied(1, "B");
    expect((await call("/api/proposal/1/rationale/accept", { set: SET, id, decision, revision: 1 }, CHAIR)).status).toBe(201);
  });
});

describe("taking one out", () => {
  beforeEach(async () => {
    await tied(1, "B");
    await tied(1, "C");
  });

  it("leaves the others together and says so at each of them", async () => {
    const before = (await events()).length;
    const res = await leave(2);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ id: "B", number: 2, goesWith: [] });
    expect(await companions()).toEqual({ A: ["C"], C: ["A"] });
    expect((await events()).slice(before).map((e) => [e.id, e.note])).toEqual([
      ["A", "Now with #C"],
      ["B", "No longer with #A and #C"],
      ["C", "Now with #A"],
    ]);
  });

  it("clears both of a pair", async () => {
    await leave(3);
    const before = (await events()).length;
    await leave(1);
    expect(await groups()).toEqual([]);
    expect((await events()).slice(before).map((e) => [e.id, e.note])).toEqual([
      ["A", "No longer with #B"],
      ["B", "No longer with #A"],
    ]);
  });

  it("writes nothing when it is out already", async () => {
    await leave(2);
    const n = await events();
    const res = await post(2, { remove: true, seen: 0 });
    expect([res.status, await events()]).toEqual([201, n]);
  });

  it("refuses a sender who has not seen another join", async () => {
    const seen = await seenOf("B");
    await tied(1, "D");
    expect(await code(await post(2, { remove: true, seen }))).toEqual([409, "tie-changed"]);
  });

  it("is the chair's or that proposal's author's: the author of another in the group has no say", async () => {
    for (const as of [PAT, SAM, NINA, ALT, OUTSIDER]) expect((await leave(2, as)).status).toBe(403);
    // The author of `add` is not an author of the one taken out.
    expect((await post(2, { remove: true, add: "A", seen: 0 }, PAT)).status).toBe(400);
    expect((await leave(2, LEE)).status).toBe(201);
    expect((await leave(1, PAT)).status).toBe(201);
  });
});

describe("later writes that would break a group", () => {
  const relate = (n: number, alternatives: string[], d = deps()) =>
    call(`/api/proposal/${n}/alternatives`, { set: SET, expectedRev: 1, alternatives }, CHAIR, d);
  const edit = async (n: number, alternatives: string[], as = PAT, d = deps()) =>
    call(
      `/api/proposal/${n}/edit`,
      {
        set: SET,
        expectedRev: 1,
        title: "A",
        sections: [],
        alternatives,
        changes: [{ doc: "bylaws", text: BASE.replace("One.", "Uno."), baseSha: await sha256Hex(BASE) }],
      },
      as,
      d,
    );
  const revisions = async () => (await one("SELECT count(*) AS n FROM proposal_revisions"))!["n"];
  /** The condition asked before the write: what lands next is between it and the batch. */
  const AFTER_CHECK = (sql: string) => sql.includes("group_id") && sql.includes("ELSE 0 END AS ok");

  it("refuses naming one it goes with as a competing version, by the chair or the author", async () => {
    await tied(1, "B");
    const before = await revisions();
    expect(await code(await relate(1, ["B"]))).toEqual([409, "goes-with"]);
    expect(await code(await relate(2, ["E", "A"]))).toEqual([409, "goes-with"]);
    expect(await code(await edit(1, ["B"]))).toEqual([409, "goes-with"]);
    expect(await revisions()).toEqual(before);
    expect((await relate(1, ["E"])).status).toBe(201);
  });

  it("lets the author name one it does not go with", async () => {
    await tied(1, "B");
    expect((await edit(1, ["E"])).status).toBe(201);
  });

  it.each([
    ["relate", () => relate(1, ["B"], deps({ db: afterRead(AFTER_CHECK, () => tied(1, "B")) }))],
    ["edit", () => edit(1, ["B"], PAT, deps({ db: afterRead(AFTER_CHECK, () => tied(1, "B")) }))],
  ])("refuses %s when the tie lands while it is in flight", async (_name, send) => {
    const before = await revisions();
    expect(await code(await send())).toEqual([409, "goes-with"]);
    expect(await revisions()).toEqual(before);
    expect(await companions()).toEqual({ A: ["B"], B: ["A"] });
  });
});

describe("declaring a minority report on a proposal that goes with others", () => {
  /** A declared the minority report for the decided D. */
  const declareA = async (over: Record<string, unknown> = {}, as = SAM, d = deps()) =>
    call("/api/proposal/1/minority-report", { set: SET, action: "declare", for: "D", rev: 1, seen: await seenOf("A"), ...over }, as, d);
  const reports = async () => (await one("SELECT count(*) AS n FROM minority_reports"))!["n"];

  beforeEach(async () => {
    await decide("D");
    await tied(1, "B");
  });

  it("takes it out in the same write: a pair is no group, and both say so, by the declarer", async () => {
    const before = (await events()).length;
    // Neither an author of either nor the chair: who may declare is unchanged.
    expect((await declareA()).status).toBe(201);
    expect(await groups()).toEqual([]);
    expect((await events()).slice(before)).toEqual([
      { id: "A", note: "No longer with #B", by: "Sam Member" },
      { id: "B", note: "No longer with #A", by: "Sam Member" },
    ]);
    expect(await reports()).toBe(1);
  });

  it("leaves the other two of three together", async () => {
    await tied(1, "C");
    const before = (await events()).length;
    expect((await declareA()).status).toBe(201);
    expect(await companions()).toEqual({ B: ["C"], C: ["B"] });
    expect((await events()).slice(before).map((e) => [e.id, e.note])).toEqual([
      ["A", "No longer with #B and #C"],
      ["B", "Now with #C"],
      ["C", "Now with #B"],
    ]);
  });

  it("restores nothing when the declaration is undone, and a report can still not be tied", async () => {
    await declareA();
    expect(await code(await tie(1, "B"))).toEqual([409, "bad-tie"]);
    expect((await call("/api/proposal/1/minority-report", { set: SET, action: "undeclare" }, CHAIR)).status).toBe(403);
    expect((await call("/api/proposal/1/minority-report", { set: SET, action: "undeclare" }, PAT)).status).toBe(201);
    expect(await groups()).toEqual([]);
  });

  it("refuses a declarer who has not seen what it goes with", async () => {
    const seen = await seenOf("A");
    await tied(1, "C");
    for (const stale of [{ seen }, { seen: undefined }]) expect(await code(await declareA(stale))).toEqual([409, "tie-changed"]);
    expect([await reports(), (await groups()).length]).toEqual([0, 3]);
  });

  it("asks nothing of what was seen where it goes with nothing now", async () => {
    await leave(1);
    const before = (await events()).length;
    expect((await declareA({ seen: 0 })).status).toBe(201);
    expect((await events()).length).toBe(before);
  });

  it("takes `seen` for declare alone, and only a number", async () => {
    for (const over of [{ seen: -1 }, { seen: "1" }, { seen: null }])
      expect(await code(await declareA(over)), JSON.stringify(over)).toEqual([400, "bad-request"]);
    expect(await code(await call("/api/proposal/1/minority-report", { set: SET, action: "undeclare", seen: 0 }, PAT))).toEqual([
      400,
      "bad-request",
    ]);
  });

  // The 1st batch is the sign-in lookup, the 2nd what the handler reads before it declares.
  const during = (action: () => Promise<unknown>) => deps({ db: afterBatch(t.db, 2, action) });

  it("refuses when a tie lands on one that went with nothing, between the read and the batch", async () => {
    await leave(1);
    const res = await declareA(
      {},
      SAM,
      during(() => tied(1, "C")),
    );
    expect(await code(res)).toEqual([409, "tie-changed"]);
    expect([await reports(), await companions()]).toEqual([0, { A: ["C"], C: ["A"] }]);
  });

  it("refuses when the group changes between the read and the batch", async () => {
    const res = await declareA(
      {},
      SAM,
      during(() => tied(2, "C")),
    );
    expect(await code(res)).toEqual([409, "tie-changed"]);
    expect([await reports(), (await groups()).length]).toEqual([0, 3]);
  });

  it("is judged again, and goes through, when something of the group moved that is nothing to it", async () => {
    const res = await declareA(
      {},
      SAM,
      during(() => run("UPDATE proposals SET status_id = 'recommended' WHERE id = 'B'")),
    );
    expect(res.status).toBe(201);
    expect([await reports(), await groups()]).toEqual([1, []]);
  });

  it("tells the second of two who declare it that it is declared, not that its group changed", async () => {
    const res = await declareA(
      {},
      SAM,
      during(() => declareA({}, PAT)),
    );
    expect(await code(res)).toEqual([409, "already-declared"]);
    expect(await reports()).toBe(1);
  });
});

describe("what lands while a tie is in flight", () => {
  /** The rows the rules are judged on, read alone: what happens next lands before the batch. */
  const READ = (sql: string) => sql.startsWith("SELECT json_group_array");
  const during = (action: () => Promise<unknown>) => deps({ db: afterRead(READ, action) });

  it("refuses when another joins", async () => {
    await tied(1, "B");
    const res = await tie(
      1,
      "C",
      CHAIR,
      during(() => tied(2, "D")),
    );
    expect(await code(res)).toEqual([409, "tie-changed"]);
    expect(await companions()).toMatchObject({ A: ["B", "D"] });
  });

  it("ties all the same when only a result was recorded on one of them", async () => {
    const res = await tie(
      1,
      "B",
      CHAIR,
      during(() => decide("B")),
    );
    expect([res.status, (await json(res))["goesWith"]]).toEqual([201, ["B"]]);
    expect((await events()).length).toBe(2);
  });

  it("answers as done when the same was done already", async () => {
    const res = await tie(
      1,
      "B",
      CHAIR,
      during(() => tied(2, "A")),
    );
    expect([res.status, (await json(res))["goesWith"]]).toEqual([201, ["B"]]);
    expect((await events()).length).toBe(2);
    const out = await leave(
      1,
      CHAIR,
      during(() => leave(2)),
    );
    expect([out.status, (await events()).length]).toEqual([201, 4]);
  });

  it.each([
    ["the caller leaves the list", "DELETE FROM members WHERE name = 'Pat Member'", 403, "forbidden"],
    ["the caller loses the role", "UPDATE member_roles SET role = 'alternate'", 403, "forbidden"],
    ["the proposal is given to another", "UPDATE proposals SET proposer_fingerprint = NULL WHERE id = 'A'", 403, "forbidden"],
    ["the partner is withdrawn", "UPDATE proposals SET state = 'withdrawn' WHERE id = 'B'", 409, "bad-tie"],
    ["the cycle closes", "UPDATE proposals SET state = 'cycle-closed'", 409, "closed"],
    [
      "the proposal is declared a report",
      "INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'D', 'now')",
      409,
      "bad-tie",
    ],
    [
      "the two become competing versions",
      "UPDATE proposal_revisions SET alternatives_json = '[\"A\"]' WHERE proposal_id = 'B'",
      409,
      "competing-tie",
    ],
  ])("refuses when %s", async (_name, sql, status, error) => {
    const res = await tie(
      1,
      "B",
      PAT,
      during(() => run(sql)),
    );
    expect(await code(res)).toEqual([status, error]);
    expect(await groups()).toEqual([]);
    expect(await events()).toEqual([]);
  });

  it("goes through on a second look after a change the rules do not mind", async () => {
    const res = await tie(
      1,
      "B",
      CHAIR,
      during(() => run("UPDATE proposals SET status_id = 'recommended' WHERE id = 'A'")),
    );
    expect(res.status).toBe(201);
    expect((await events()).length).toBe(2);
  });

  it("refuses the chair demoted to a member, who wrote neither", async () => {
    const res = await tie(
      1,
      "B",
      CHAIR,
      during(() => run("UPDATE member_roles SET role = 'member' WHERE role = 'chair'")),
    );
    expect(await code(res)).toEqual([403, "forbidden"]);
    expect(await events()).toEqual([]);
  });
});
