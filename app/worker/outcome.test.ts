// POST /api/admin/outcome (SPEC §19): an instance admin adds or puts right what became of a proposal its cycle closed.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { closedWith, endedWords } from "../core/proposalView";
import { addMember, addProposal, addSet, addStatusEvent } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { KEY, NOW, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const CHAIR = "chair@example.org";
const { call, deps, afterRead } = writeKit(() => t.db);
const SET = "birthday-party";

const events = async () =>
  (
    await t.db
      .prepare("SELECT id, proposal_id, event_kind, target_event_id, note, recorder_name, recorded_date FROM status_events ORDER BY id")
      .all()
  ).results as Array<Record<string, unknown>>;
const latest = async (id: string) => Number((await events()).filter((e) => e["proposal_id"] === id).at(-1)!["id"]);
const send = (body: Record<string, unknown>, as = ROOT, d = deps()) => call("/api/admin/outcome", { set: SET, number: 1, ...body }, as, d);
const answer = async (res: Response) => [res.status, (await json(res))["error"]];
const shown = async (id = "A") => {
  const set = (await assembleSnapshot(t.db, { now: () => NOW })).sets.find((s) => s.id === SET)!;
  return { set, p: set.proposals.find((p) => p.id === id)! };
};

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, SET, { cycle: "2029" });
  for (const [email, name, admin] of [
    [ROOT, "Ruth Root", true],
    [CHAIR, "Chris Chair", false],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, admin });
  await t.db
    .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, ?, 'chair')")
    .bind(await fingerprint(CHAIR, KEY), SET)
    .run();
  for (const [id, number] of [
    ["A", 1],
    ["B", 2],
  ] as const) {
    await addProposal(t.db, { set: SET, id, number, changes: {}, status: "draft", state: "cycle-closed" });
    await addStatusEvent(t.db, { set: SET, proposal: id, status: "draft", kind: "cycle-closed" });
  }
  await t.db.prepare("UPDATE proposals SET cycle = '2027'").run();
  await addProposal(t.db, { set: SET, id: "C", number: 3, changes: {}, status: "draft" });
});

describe("admin outcome", () => {
  it("adds the outcome a close left out, then corrects it; every note stays, and the latest is shown", async () => {
    const close = await latest("A");
    expect((await send({ event: close, note: "Failed" })).status).toBe(201);
    const first = await latest("A");
    expect((await send({ event: first, note: " Adopted as recommended " })).status).toBe(201);
    expect((await events()).filter((e) => e["proposal_id"] === "A").slice(-3)).toEqual([
      expect.objectContaining({ id: close, event_kind: "cycle-closed", note: null }),
      expect.objectContaining({ event_kind: "outcome", target_event_id: close, note: "Failed" }),
      expect.objectContaining({
        event_kind: "outcome",
        target_event_id: close,
        note: "Adopted as recommended",
        recorder_name: "Ruth Root",
        recorded_date: NOW.slice(0, 10),
      }),
    ]);
    const { set, p } = await shown();
    expect(p.state).toBe("closed");
    expect(closedWith(set, p)?.note).toBe("Adopted as recommended");
    expect(endedWords(set, p)).toBe("Closed with the 2027 cycle: Adopted as recommended.");
  });

  it("takes one of two sent for the same reading, from two admins, two tabs or a repeated send", async () => {
    const event = await latest("A");
    expect((await send({ event, note: "Failed" })).status).toBe(201);
    const after = await events();
    expect(await answer(await send({ event, note: "Failed" }))).toEqual([409, "stale-correction"]);
    expect(await answer(await send({ event, note: "Not reached" }))).toEqual([409, "stale-correction"]);
    expect(await events()).toEqual(after);
  });

  it("refuses the one that lands second between the check and the write", async () => {
    const event = await latest("A");
    const raced = afterRead("AS latest", async () => {
      expect((await send({ event, note: "Not reached" })).status).toBe(201);
    });
    expect(await answer(await send({ event, note: "Failed" }, ROOT, deps({ db: raced })))).toEqual([409, "stale-correction"]);
    expect((await events()).filter((e) => e["event_kind"] === "outcome").map((e) => e["note"])).toEqual(["Not reached"]);
  });

  it("refuses an event of another proposal, an earlier close, an open proposal, and one that is not there", async () => {
    const first = await latest("A");
    await addStatusEvent(t.db, { set: SET, proposal: "A", status: "draft", kind: "cycle-closed" });
    const before = await events();
    expect(await answer(await send({ event: first, note: "Failed" }))).toEqual([409, "stale-correction"]);
    expect(await answer(await send({ event: await latest("B"), note: "Failed" }))).toEqual([409, "stale-correction"]);
    expect(await answer(await send({ number: 3, event: first, note: "Failed" }))).toEqual([409, "not-closed"]);
    expect(await answer(await send({ number: 99, event: first, note: "Failed" }))).toEqual([404, "not-found"]);
    expect(await events()).toEqual(before);
  });

  it("is an admin's alone, also when the flag is taken away before the write", async () => {
    const event = await latest("A");
    const before = await events();
    expect((await send({ event, note: "Failed" }, CHAIR)).status).toBe(403);
    const demote = () => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run();
    const raced = afterRead("AS latest", demote);
    expect((await send({ event, note: "Failed" }, ROOT, deps({ db: raced }))).status).toBe(403);
    expect(await events()).toEqual(before);
  });

  it("takes 500 characters on one line without hidden characters, and nothing else", async () => {
    const event = await latest("A");
    for (const note of ["", "  ", "x".repeat(501), "two\nlines", "a\u202eb", 7, undefined])
      expect(await answer(await send({ event, note })), String(note).slice(0, 10)).toEqual([400, "bad-request"]);
    expect((await send({ event: String(event), note: "Failed" })).status).toBe(400);
    const long = `${"> ".repeat(100)}${"w".repeat(300)}`;
    expect((await send({ event, note: long })).status).toBe(201);
    const { set, p } = await shown();
    expect(closedWith(set, p)?.note).toBe(long);
  });
});
