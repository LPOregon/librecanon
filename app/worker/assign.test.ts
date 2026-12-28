// POST /api/proposal/<n>/assign (SPEC §5, §10, §20): the chair gives a proposal whose author left the committee to another member; the
// author's return, the target's removal and the caller's demotion while it is in flight, and what the record and a redacted reader keep.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { redactSnapshot } from "../core/redact";
import { addMember, addProposal, addSet, addStatusEvent, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, json, writeKit } from "./testkit";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const PAT = "pat@example.org";
const LEE = "lee@example.org";
const CHAIR = "chair@example.org";
const ALT = "alt@example.org";
const { call, deps, afterRead } = writeKit(() => t.db);
const SET = "birthday-party";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";

const run = (sql: string, ...v: unknown[]) =>
  t.db
    .prepare(sql)
    .bind(...v)
    .run();
const one = (sql: string) => t.db.prepare(sql).first<Record<string, unknown>>();
const idOf = async (email: string) =>
  (await t.db
    .prepare("SELECT id FROM members WHERE fingerprint = ?")
    .bind(await fingerprint(email, KEY))
    .first<{ id: number }>())!.id;
const remove = async (email: string) => run("DELETE FROM members WHERE fingerprint = ?", await fingerprint(email, KEY));
const assigned = async () =>
  (await t.db.prepare("SELECT note, recorder_name AS by FROM status_events WHERE event_kind = 'assigned'").all()).results;
const code = async (res: Response) => [res.status, (await json(res))["error"]];

let lee: number;
const assign = (over: Record<string, unknown> = {}, as = CHAIR, d = deps(), n = 1) =>
  call(`/api/proposal/${n}/assign`, { set: SET, to: lee, ...over }, as, d);
const change = { doc: "bylaws", text: "# Bylaws\n\nOne!\nTwo.\n" };

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, SET, {
    statuses: [
      { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
      { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
      { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
    ],
  });
  await setDocument(t.db, SET, "bylaws", BASE);
  for (const [email, name, role] of [
    [PAT, "Pat Member", "member"],
    [LEE, "Lee Member", "member"],
    [CHAIR, "Chair Person", "chair"],
    [ALT, "Alex Alt", "alternate"],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { [SET]: role } });
  lee = await idOf(LEE);
  await addProposal(t.db, { id: "A", number: 1, title: "First", changes: { bylaws: change.text } });
  await run("UPDATE proposals SET proposer_fingerprint = ?, proposer_name = 'Pat Member'", await fingerprint(PAT, KEY));
  await remove(PAT);
});

describe("POST /api/proposal/<n>/assign", () => {
  it("makes the member its author, says so in the record, and lets them withdraw it", async () => {
    const res = await assign();
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, dataVersion: expect.any(Number) as number });
    expect(await one("SELECT proposer_name, proposer_fingerprint, state, current_rev, filing_key_hash FROM proposals")).toEqual({
      proposer_name: "Lee Member",
      proposer_fingerprint: await fingerprint(LEE, KEY),
      state: "open",
      current_rev: 1,
      filing_key_hash: null,
    });
    expect(await assigned()).toEqual([{ note: "From Pat Member to Lee Member", by: "Chair Person" }]);
    const p = (await assembleSnapshot(t.db)).sets[0]!.proposals[0]!;
    expect([p.author, p.stateHistory.map((e) => e.event)]).toEqual(["Lee Member", ["assigned"]]);
    const words = { set: SET, title: "First, again", sections: [], changes: [{ ...change, baseSha: await sha256Hex(BASE) }] };
    expect((await call("/api/proposal/1/edit", { ...words, expectedRev: 1 }, LEE)).status).toBe(201);
    expect((await call("/api/proposal/1/withdraw", { set: SET, expectedRev: 2, action: "withdraw" }, LEE)).status).toBe(201);
  });

  it("assigns one imported without an author", async () => {
    await run("UPDATE proposals SET proposer_fingerprint = NULL, proposer_name = 'Seed import'");
    expect((await assign()).status).toBe(201);
    expect(await assigned()).toEqual([{ note: "From Seed import to Lee Member", by: "Chair Person" }]);
  });

  it("refuses a second request, for the same person or another: one event only", async () => {
    expect((await assign()).status).toBe(201);
    expect(await code(await assign())).toEqual([409, "author-present"]);
    expect(await code(await assign({ to: await idOf(CHAIR) }))).toEqual([409, "author-present"]);
    expect(await assigned()).toHaveLength(1);
  });

  it("refuses what it should, and writes nothing", async () => {
    for (const over of [{ to: "1" }, { to: 0 }, { to: undefined }, { set: "x y" }, { date: "soon" }, { extra: 1 }])
      expect((await assign(over)).status, JSON.stringify(over)).toBe(400);
    for (const as of [LEE, ALT]) expect(await code(await assign({}, as))).toEqual([403, "forbidden"]);
    expect(await code(await assign({}, CHAIR, deps(), 9))).toEqual([404, "not-found"]);
    expect(await code(await assign({ to: await idOf(ALT) }))).toEqual([409, "not-a-member"]);
    expect(await code(await assign({ to: 999 }))).toEqual([409, "not-a-member"]);
    await run("UPDATE proposals SET state = 'withdrawn'");
    expect(await code(await assign())).toEqual([409, "closed"]);
    await run("UPDATE proposals SET state = 'open'");
    await run(
      "INSERT INTO minority_reports (set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at) VALUES (?, 'A', 'A', NULL, NULL, '2026-11-17T09:00:00Z')",
      SET,
    );
    expect(await code(await assign())).toEqual([409, "minority-report"]);
    expect(await assigned()).toEqual([]);
  });

  it("an author reduced to alternate no longer votes, so it can be assigned; the chair may take it", async () => {
    await addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), roles: { [SET]: "alternate" } });
    expect((await assign({ to: await idOf(CHAIR) })).status).toBe(201);
    expect(await one("SELECT proposer_name FROM proposals")).toEqual({ proposer_name: "Chair Person" });
  });

  it.each([
    [
      "the author back on the committee",
      async () => addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), roles: { [SET]: "member" } }),
      [409, "author-present"],
    ],
    ["the target removed", () => remove(LEE), [409, "not-a-member"]],
    ["the chair demoted", async () => run("UPDATE member_roles SET role = 'member' WHERE role = 'chair'"), [403, "forbidden"]],
  ] as Array<[string, () => Promise<unknown>, unknown]>)("refuses with %s between the check and the commit", async (_, action, refusal) => {
    const db = afterRead("SELECT m.fingerprint, m.name FROM members m", action);
    expect(await code(await assign({}, CHAIR, deps({ db })))).toEqual(refusal);
    expect(await one("SELECT proposer_name FROM proposals")).toEqual({ proposer_name: "Pat Member" });
    expect(await assigned()).toEqual([]);
  });

  it("assigns an amendment, and leaves a decided proposal's status and lock alone", async () => {
    await addProposal(t.db, {
      id: "A-1",
      number: 2,
      title: "Amend",
      parent: "A",
      status: "pending",
      changes: { bylaws: "# Bylaws\n\nOne?\nTwo.\n" },
    });
    await addStatusEvent(t.db, { proposal: "A", status: "recommended", boundRev: 1, consensus: true });
    await run("UPDATE proposals SET status_id = 'recommended', lock_state = 'decided' WHERE id = 'A'");
    expect((await assign({}, CHAIR, deps(), 2)).status).toBe(201);
    expect((await assign()).status).toBe(201);
    expect(await one("SELECT status_id, lock_state FROM proposals WHERE id = 'A'")).toEqual({
      status_id: "recommended",
      lock_state: "decided",
    });
  });

  it("tells a redacted reader neither name", async () => {
    await assign();
    const text = JSON.stringify(redactSnapshot(await assembleSnapshot(t.db)));
    expect(text).toContain('"assigned"');
    expect(text).not.toMatch(/Pat Member|Lee Member/);
  });
});
