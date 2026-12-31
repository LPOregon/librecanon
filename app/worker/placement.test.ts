// POST /api/proposal/<n>/placement and /correction (SPEC §5, Status and committee decisions: placement votes and clerical corrections): the chair records a vote that moves a
// standing recommendation within the report, or corrects a miscopied count. Neither changes status or lock; both append, never update.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import type { WriteDeps } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());
const { call, afterRead, deps } = writeKit(() => t.db);

const PAT = "pat@example.org";
const CHAIR = "chair@example.org";
const ALT = "alt@example.org";
const ELSEWHERE = "elsewhere@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "noted", label: "Noted", applies_to: ["proposal"], decided: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, roles: ["chair"] },
];
const T921 = { yes: 9, no: 2, abstain: 1 };
const T831 = { yes: 8, no: 3, abstain: 1 };
const T741 = { yes: 7, no: 4, abstain: 1 };

const seed = async () => {
  await addSet(t.db, "birthday-party", { cycle: "2027", statuses: STATUSES });
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  for (const [email, name, role] of [
    [PAT, "Pat Member", "member"],
    [CHAIR, "Chris Chair", "chair"],
    [ALT, "Alex Alternate", "alternate"],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { "birthday-party": role } });
  }
  await addSet(t.db, "other");
  await addMember(t.db, { fingerprint: await fingerprint(ELSEWHERE, KEY), name: "Elsewhere Chair", roles: { other: "chair" } });
  await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: BASE.replace("One.", "Uno.") }, status: "discussing" });
};
const decide = (status = "recommended", tally: unknown = T921, n = 1) =>
  call("/api/status", { set: "birthday-party", number: n, event: "status", status, expectedRev: 1, tally }, CHAIR);
/** A seeded set whose proposal #1 stands recommended 9 yes, 2 no, 1 abstain; returns that decision's event id. */
const recommended = async () => {
  await seed();
  const res = await decide();
  expect(res.status).toBe(201);
  return (await json(res))["event"] as number;
};
/** The newest decision recorded on #1: the one a sheet opened now would bind, unless a test names another. */
const newestDecision = async () =>
  (await t.db
    .prepare(
      "SELECT COALESCE(MAX(id), 1) AS id FROM status_events WHERE proposal_id = 'A' AND event_kind = 'status' AND reconsiders_event_id IS NULL",
    )
    .first<{ id: number }>())!.id;
const place = async (n: number, over: Record<string, unknown> = {}, as = CHAIR, d?: WriteDeps) =>
  call(
    `/api/proposal/${n}/placement`,
    {
      set: "birthday-party",
      decision: await newestDecision(),
      expectedRev: 1,
      expected: 0,
      question: "Move this to the reserve list?",
      placement: "reserve",
      carried: true,
      tally: { yes: 7, no: 2, abstain: 0 },
      ...over,
    },
    as,
    d,
  );
const correct = (n: number, over: Record<string, unknown> = {}, as = CHAIR, d?: WriteDeps) =>
  call(
    `/api/proposal/${n}/correction`,
    {
      set: "birthday-party",
      expected: 0,
      tally: T831,
      reason: "Miscopied from the minutes",
      source: "Minutes of 12 November, p. 2",
      ...over,
    },
    as,
    d,
  );
const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const count = async (table: string) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).n;
const version = async () => (await one<{ v: number }>("SELECT data_version AS v FROM instance_settings")).v;
const state = (id = "A") =>
  one<{ status_id: string; lock_state: string }>(
    "SELECT status_id, lock_state FROM proposals WHERE set_id = 'birthday-party' AND id = ?",
    id,
  );
const lastEvent = () => one<Record<string, unknown>>("SELECT * FROM status_events ORDER BY id DESC LIMIT 1");
const EVENTS_READ = (sql: string) => sql.startsWith("SELECT id, event_kind, status_id");
const demote = (email: string) => async () =>
  void (await t.db
    .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
    .bind(await fingerprint(email, KEY))
    .run());

describe("who may record a placement vote or a correction", () => {
  it("is the set's chair alone: a member, an alternate and another set's chair are refused before anything is read or written", async () => {
    const rec = await recommended();
    const before = [await count("status_events"), await version()];
    for (const who of [PAT, ALT, ELSEWHERE]) {
      expect((await place(1, {}, who)).status).toBe(403);
      expect((await correct(1, { corrects: rec }, who)).status).toBe(403);
    }
    expect([await count("status_events"), await version()]).toEqual(before);
  });
  it("refuses a chair demoted between the check and the commit (403), writing nothing", async () => {
    const rec = await recommended();
    const before = [await count("status_events"), await version()];
    expect((await place(1, {}, CHAIR, deps({ db: afterRead(EVENTS_READ, demote(CHAIR)) }))).status).toBe(403);
    expect([await count("status_events"), await version()]).toEqual(before);
    await t.db
      .prepare("UPDATE member_roles SET role = 'chair' WHERE fingerprint = ?")
      .bind(await fingerprint(CHAIR, KEY))
      .run();
    expect((await correct(1, { corrects: rec }, CHAIR, deps({ db: afterRead(EVENTS_READ, demote(CHAIR)) }))).status).toBe(403);
    expect([await count("status_events"), await version()]).toEqual(before);
  });
});

describe("simultaneous and repeated requests", () => {
  it("records one of two identical corrections sent from two tabs; the other is refused", async () => {
    const rec = await recommended();
    const [a, b] = await Promise.all([correct(1, { corrects: rec }), correct(1, { corrects: rec })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await count("status_events WHERE event_kind = 'correction'")).toBe(1);
  });
  it("refuses whole a correction when another lands between its check and its commit", async () => {
    const rec = await recommended();
    const res = await correct(
      1,
      { corrects: rec, tally: T741 },
      CHAIR,
      deps({ db: afterRead(EVENTS_READ, () => correct(1, { corrects: rec })) }),
    );
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: "stale-correction" });
    expect(await count("status_events WHERE event_kind = 'correction'")).toBe(1);
    expect(JSON.parse(String((await lastEvent())["tally_json"]))).toEqual(T831);
  });
  it("never lands a placement on a decision reconsidered in the meantime", async () => {
    const rec = await recommended();
    const reconsider = () =>
      call("/api/status", { set: "birthday-party", number: 1, event: "status", reconsidersEventId: rec, note: "Moved and carried" }, CHAIR);
    const res = await place(1, {}, CHAIR, deps({ db: afterRead(EVENTS_READ, reconsider) }));
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: "not-decided" });
    expect(await count("status_events WHERE event_kind = 'placement'")).toBe(0);
  });
  it("refuses a sheet opened on a decision since reconsidered and recommended again on the same wording, leaving the new recommendation in the report", async () => {
    const rec = await recommended();
    const sheet = { decision: rec, expectedRev: 1, expected: 0, placement: "cut", question: "Remove #1 from the report?" }; // captured when the chair opened it
    expect(
      (
        await call(
          "/api/status",
          { set: "birthday-party", number: 1, event: "status", reconsidersEventId: rec, note: "Moved and carried" },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    expect((await decide()).status).toBe(201);
    const before = [await count("status_events"), await version()];
    const res = await place(1, sheet);
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: "stale-decision" });
    expect([await count("status_events"), await version()]).toEqual(before);
    expect(await count("status_events WHERE event_kind = 'placement'")).toBe(0);
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });
  it("refuses whole a placement when its decision is reconsidered and recommended again between its check and its commit", async () => {
    const rec = await recommended();
    const replace = async () => {
      await call(
        "/api/status",
        { set: "birthday-party", number: 1, event: "status", reconsidersEventId: rec, note: "Moved and carried" },
        CHAIR,
      );
      await decide();
    };
    const res = await place(1, { decision: rec, placement: "cut" }, CHAIR, deps({ db: afterRead(EVENTS_READ, replace) }));
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ error: "stale-decision" });
    expect(await count("status_events WHERE event_kind = 'placement'")).toBe(0);
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });
  it("refuses a placement when the set's statuses changed between its check and its commit, and lets another settings change through", async () => {
    const rec = await recommended();
    const config = async (statuses: unknown) =>
      void (await t.db
        .prepare("UPDATE sets SET config_json = ? WHERE id = 'birthday-party'")
        .bind(JSON.stringify({ cycle: "2027", name: "Renamed", statuses }))
        .run());
    const out = STATUSES.map((x) => (x.id === "recommended" ? { ...x, in_package: false } : x));
    const res = await place(1, { decision: rec }, CHAIR, deps({ db: afterRead(EVENTS_READ, () => config(out)) }));
    expect(await json(res)).toMatchObject({ error: "not-in-package" });
    await config(STATUSES);
    expect((await place(1, { decision: rec }, CHAIR, deps({ db: afterRead(EVENTS_READ, () => config(STATUSES)) }))).status).toBe(201);
    expect(await count("status_events WHERE event_kind = 'placement'")).toBe(1);
  });
  it("refuses the same placement resubmitted after a lost response: the first is now the latest", async () => {
    await recommended();
    expect((await place(1)).status).toBe(201);
    const again = await place(1, { expected: 0 });
    expect(again.status).toBe(409);
    expect(await json(again)).toMatchObject({ error: "stale-placement" });
    expect(await count("status_events WHERE event_kind = 'placement'")).toBe(1);
  });
});

describe("POST /api/proposal/<n>/placement", () => {
  it("records a carried cut as stated, without inverting a favourable count, and leaves status and lock alone", async () => {
    const rec = await recommended();
    const res = await place(1, {
      question: "Remove #1 from the report?",
      placement: "cut",
      carried: true,
      ballot: "Ballot 11",
      note: "Too long for the agenda",
    });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ ok: true, id: "A", number: 1, dataVersion: 3 });
    expect(await lastEvent()).toMatchObject({
      event_kind: "placement",
      status_id: "recommended",
      target_event_id: rec,
      placement: "cut",
      carried: 1,
      question: "Remove #1 from the report?",
      bound_rev: 1,
      ballot: "Ballot 11",
      note: "Too long for the agenda",
      tally_json: '{"yes":7,"no":2,"abstain":0}',
      recorder_name: "Chris Chair",
    });
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });
  it("records a lost motion to cut with its counts, and the placement stands", async () => {
    await recommended();
    expect((await place(1, { placement: "cut", carried: false, tally: { yes: 3, no: 6, abstain: 0 } })).status).toBe(201);
    expect(await lastEvent()).toMatchObject({ carried: 0, tally_json: '{"yes":3,"no":6,"abstain":0}' });
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });
  it("takes a roll call's own count, general consent or a reported consensus", async () => {
    await recommended();
    expect(
      (
        await place(1, {
          tally: undefined,
          roll: [
            { member: "Pat Member", vote: "yes" },
            { member: "Chris Chair", vote: "no" },
          ],
        })
      ).status,
    ).toBe(201);
    expect(await lastEvent()).toMatchObject({ tally_json: '{"yes":1,"no":1,"abstain":0}' });
    const latest = (await lastEvent())["id"];
    expect((await place(1, { tally: undefined, withoutObjection: true, expected: latest })).status).toBe(201);
    expect((await place(1, { tally: undefined, consensus: true, expected: (await lastEvent())["id"] })).status).toBe(201);
    expect(await lastEvent()).toMatchObject({ consensus: 1, tally_json: null });
  });
  it.each([
    ["no proposal", async () => place(9), 404, "not-found"],
    ["a withdrawn proposal", async () => (await t.db.prepare("UPDATE proposals SET state = 'withdrawn'").run(), place(1)), 409, "closed"],
    ["a stale revision", async () => place(1, { expectedRev: 2 }), 409, "stale-revision"],
    ["no votes cast", async () => place(1, { tally: { yes: 0, no: 0, abstain: 0 } }), 400, "manner-required"],
    [
      "a roll name not on the roster",
      async () => place(1, { tally: undefined, roll: [{ member: "Nobody Here", vote: "yes" }] }),
      400,
      "unknown-member",
    ],
    ["no decision named", async () => place(1, { decision: undefined }), 400, "bad-request"],
    ["a blank question", async () => place(1, { question: "  " }), 400, "bad-request"],
    ["an unknown placement", async () => place(1, { placement: "held" }), 400, "bad-request"],
    ["no outcome", async () => place(1, { carried: undefined }), 400, "bad-request"],
    ["two manners", async () => place(1, { withoutObjection: true }), 400, "bad-request"],
    [
      "a roll beside consent",
      async () => place(1, { tally: undefined, roll: [{ member: "Pat Member", vote: "yes" }], withoutObjection: true }),
      400,
      "bad-request",
    ],
    ["a date more than a day ahead", async () => place(1, { date: "2026-11-20" }), 400, "bad-date"],
  ])("refuses %s, writing nothing", async (_, send, code, error) => {
    await recommended();
    const before = [await count("status_events"), await version()];
    const res = await send();
    expect(res.status).toBe(code);
    expect(await json(res)).toMatchObject({ error });
    expect([await count("status_events"), await version()]).toEqual(before);
  });
  it("starts a new recommendation in the main report: a vote on a reconsidered decision is not its latest", async () => {
    const rec = await recommended();
    expect((await place(1)).status).toBe(201);
    expect(
      (
        await call(
          "/api/status",
          { set: "birthday-party", number: 1, event: "status", reconsidersEventId: rec, note: "Moved and carried" },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    expect((await decide()).status).toBe(201);
    expect((await place(1, { expected: 0 })).status).toBe(201);
  });
  it("refuses an undecided proposal, one decided outside the package, and an amendment", async () => {
    await seed();
    expect(await json(await place(1))).toMatchObject({ error: "not-decided" });
    expect((await decide("noted", T921)).status).toBe(201);
    expect(await json(await place(1))).toMatchObject({ error: "not-in-package" });
    await addProposal(t.db, { id: "A.a1", number: 2, parent: "A", changes: { bylaws: BASE.replace("Two.", "Zwei.") }, status: "pending" });
    expect((await place(2)).status).toBe(400);
    expect(await count("status_events WHERE event_kind = 'placement'")).toBe(0);
  });
});

describe("POST /api/proposal/<n>/correction", () => {
  it("appends a correction naming the event, reason, source, recorder and time, and keeps the original row byte for byte", async () => {
    const rec = await recommended();
    const original = await one<Record<string, unknown>>("SELECT * FROM status_events WHERE id = ?", rec);
    const res = await correct(1, { corrects: rec, date: "2026-11-16" });
    expect(res.status).toBe(201);
    expect(await lastEvent()).toMatchObject({
      event_kind: "correction",
      target_event_id: rec,
      tally_json: JSON.stringify(T831),
      note: "Miscopied from the minutes",
      ballot: "Minutes of 12 November, p. 2",
      recorder_name: "Chris Chair",
      recorded_date: "2026-11-16",
      created_at: "2026-11-17T09:00:00Z",
      bound_rev: null,
    });
    expect(await one("SELECT * FROM status_events WHERE id = ?", rec)).toEqual(original);
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });
  it("corrects a placement vote, and corrects again from the latest correction", async () => {
    await recommended();
    expect((await place(1)).status).toBe(201);
    const vote = (await lastEvent())["id"] as number;
    const first = await correct(1, { corrects: vote, tally: { yes: 6, no: 3, abstain: 0 } });
    expect(first.status).toBe(201);
    expect(
      (await correct(1, { corrects: vote, expected: (await json(first))["event"], tally: { yes: 5, no: 4, abstain: 0 } })).status,
    ).toBe(201);
  });
  it("refuses as unchanged a count equal to the recorded one, a reordered roll, and a tally that matches a roll's count", async () => {
    await seed();
    const roll = [
      { member: "Pat Member", vote: "yes" },
      { member: "Chris Chair", vote: "no" },
    ];
    const res = await call(
      "/api/status",
      { set: "birthday-party", number: 1, event: "status", status: "recommended", expectedRev: 1, roll },
      CHAIR,
    );
    const rec = (await json(res))["event"] as number;
    for (const over of [{ tally: undefined, roll: [...roll].reverse() }, { tally: { yes: 1, no: 1, abstain: 0 } }]) {
      const again = await correct(1, { corrects: rec, ...over });
      expect(await json(again)).toMatchObject({ error: "count-unchanged" });
    }
    expect((await correct(1, { corrects: rec, tally: undefined, roll: [roll[0], { member: "Chris Chair", vote: "yes" }] })).status).toBe(
      201,
    );
  });
  it("treats absent members as no change: a roll prefilled with someone who joined later is the same record", async () => {
    await seed();
    const roll = [
      { member: "Pat Member", vote: "yes" },
      { member: "Chris Chair", vote: "no" },
    ];
    const rec = (
      await json(
        await call(
          "/api/status",
          { set: "birthday-party", number: 1, event: "status", status: "recommended", expectedRev: 1, roll },
          CHAIR,
        ),
      )
    )["event"] as number;
    await addMember(t.db, {
      fingerprint: await fingerprint("lee@example.org", KEY),
      name: "Lee Later",
      roles: { "birthday-party": "member" },
    });
    expect(
      await json(await correct(1, { corrects: rec, tally: undefined, roll: [...roll, { member: "Lee Later", vote: "absent" }] })),
    ).toMatchObject({ error: "count-unchanged" });
  });
  it("refuses an event with no count to correct: a consideration, agreed wording or another correction", async () => {
    await seed();
    await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1 }, CHAIR);
    const consider = (await lastEvent())["id"] as number;
    expect(await json(await correct(1, { corrects: consider }))).toMatchObject({ error: "nothing-to-correct" });
    expect((await decide()).status).toBe(201);
    const fixed = await correct(1, { corrects: (await lastEvent())["id"] });
    expect(fixed.status).toBe(201);
    expect(await json(await correct(1, { corrects: (await json(fixed))["event"], tally: T741 }))).toMatchObject({
      error: "nothing-to-correct",
    });
  });
  it("is taken after the proposal is withdrawn: it changes no state", async () => {
    const rec = await recommended();
    await t.db.prepare("UPDATE proposals SET state = 'withdrawn'").run();
    expect((await correct(1, { corrects: rec })).status).toBe(201);
  });
  it.each([
    [
      "an event of another proposal",
      async (rec: number) => (
        await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: BASE.replace("Two.", "Dos.") }, status: "discussing" }),
        correct(2, { corrects: rec })
      ),
      404,
      "not-found",
    ],
    ["an event that is not there", async () => correct(1, { corrects: 99 }), 404, "not-found"],
    ["a date more than a day ahead", async () => correct(1, { corrects: 1, date: "2026-11-20" }), 400, "bad-date"],
    [
      "a decision by general consent",
      async () => (
        await t.db.prepare("UPDATE status_events SET tally_json = NULL, without_objection = 1").run(),
        correct(1, { corrects: 1 })
      ),
      409,
      "nothing-to-correct",
    ],
    ["a count that is the same", async (rec: number) => correct(1, { corrects: rec, tally: T921 }), 409, "count-unchanged"],
    ["a stale view of the corrections", async (rec: number) => correct(1, { corrects: rec, expected: 5 }), 409, "stale-correction"],
    ["no votes", async (rec: number) => correct(1, { corrects: rec, tally: { yes: 0, no: 0, abstain: 0 } }), 400, "votes-required"],
    [
      "a roll name not on the roster",
      async (rec: number) => correct(1, { corrects: rec, tally: undefined, roll: [{ member: "Nobody Here", vote: "yes" }] }),
      400,
      "unknown-member",
    ],
    ["no source", async (rec: number) => correct(1, { corrects: rec, source: undefined }), 400, "bad-request"],
    ["no reason", async (rec: number) => correct(1, { corrects: rec, reason: " " }), 400, "bad-request"],
  ])("refuses %s, writing nothing", async (_, send, code, error) => {
    const rec = await recommended();
    const before = [await count("status_events"), await version()];
    const res = await send(rec);
    expect(res.status).toBe(code);
    expect(await json(res)).toMatchObject({ error });
    expect([await count("status_events"), await version()]).toEqual(before);
  });
});
