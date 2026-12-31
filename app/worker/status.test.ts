// POST /api/status (SPEC §5 Status and committee decisions, Formal consideration; §9 Status): one transaction, role and state re-checked inside it.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import { fingerprint } from "../core/members";
import { addMember, addProposal, addSet, setDocument, type SeedProposal } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import type { WriteDeps } from "./write";
import { assembleSnapshot } from "./snapshot";
import { standingDecision as shownStanding } from "../core/decision";
import { ownParent } from "../core/edit/draft";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());
const { call, afterRead, deps } = writeKit(() => t.db);

const PAT = "pat@example.org";
const LEE = "lee@example.org";
const CHAIR = "chair@example.org";
const ALT = "alt@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "on-hold", label: "On hold", applies_to: ["proposal"], roles: ["member", "chair"] },
  { id: "noted", label: "Noted", applies_to: ["proposal"], decided: true, roles: ["member", "chair"] },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, roles: ["chair"] },
  { id: "tabled", label: "Tabled", applies_to: ["proposal"], roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true, roles: ["chair"] },
];

const seed = async () => {
  await addSet(t.db, "birthday-party", { cycle: "2027", statuses: STATUSES });
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  for (const [email, name, role] of [
    [PAT, "Pat Member", "member"],
    [LEE, "Lee Member", "member"],
    [CHAIR, "Chris Chair", "chair"],
    [ALT, "Alex Alternate", "alternate"],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { "birthday-party": role } });
  }
  await prop("A", 1);
};
const prop = (id: string, number: number, over: Partial<SeedProposal> = {}) =>
  addProposal(t.db, {
    id,
    number,
    changes: { bylaws: BASE.replace("One.", "Uno.") },
    status: over.parent ? "pending" : "discussing",
    ...over,
  });
// A decision (one with an expectedRev) is by consent unless a test gives it a count or a roll: the manner rule has its own tests, below.
const status = (n: number, over: Record<string, unknown> = {}, as = PAT, d?: WriteDeps) => {
  const consent =
    over["expectedRev"] !== undefined &&
    over["status"] !== undefined &&
    !("tally" in over || "roll" in over || "withoutObjection" in over || "reconsidersEventId" in over);
  return call(
    `/api/status`,
    { set: "birthday-party", number: n, event: "status", status: "on-hold", ...(consent && { withoutObjection: true }), ...over },
    as,
    d,
  );
};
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
const removeMember = (email: string) => async () =>
  void (await t.db
    .prepare("DELETE FROM members WHERE fingerprint = ?")
    .bind(await fingerprint(email, KEY))
    .run());
/** The proposal's own events, read the way the endpoint reads them (a standalone read, never part of a batch). */
const EVENTS_READ = (sql: string) => sql.startsWith("SELECT id, event_kind, status_id");

describe("POST /api/status: ordinary statuses", () => {
  it("records a status a member may record: the event, the derived status, the attested recorder and the date", async () => {
    await seed();
    const res = await status(1, { note: "Waiting on counsel", ballot: "Email 4" });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ ok: true, id: "A", number: 1, status: "on-hold", lock: "draft", dataVersion: 2 });
    expect(await state()).toEqual({ status_id: "on-hold", lock_state: "draft" });
    expect(await lastEvent()).toMatchObject({
      event_kind: "status",
      status_id: "on-hold",
      bound_rev: null,
      recorder_name: "Pat Member",
      recorded_date: "2026-11-17",
      note: "Waiting on counsel",
      ballot: "Email 4",
      without_objection: 0,
      as_amended: 0,
      created_at: "2026-11-17T09:00:00Z",
    });
    expect((await one<{ f: string }>("SELECT recorder_fingerprint AS f FROM status_events")).f).toBe(await fingerprint(PAT, KEY));
  });

  it("stores the reason given with a result that turns a proposal down", async () => {
    await seed();
    // "noted" is this set's result that is decided and leaves the proposal out of the package, as "not recommended" does.
    const res = await status(1, { status: "noted", expectedRev: 1, note: "Costs too much" });
    expect(res.status).toBe(201);
    expect(await lastEvent()).toMatchObject({ event_kind: "status", status_id: "noted", note: "Costs too much" });
  });

  it("keeps a status that names no role for the chair: a member is refused, with nothing written", async () => {
    await seed();
    expect((await status(1, { status: "discussing" })).status).toBe(403);
    expect(await count("status_events")).toBe(0);
    expect((await status(1, { status: "discussing" }, CHAIR)).status).toBe(201);
  });

  it("reserves a status for the chair when the set's configuration says so, and refuses an alternate or another set's chair", async () => {
    await seed();
    expect((await status(1, { status: "tabled" })).status).toBe(403);
    expect((await status(1, { status: "on-hold" }, ALT)).status).toBe(403);
    await addSet(t.db, "other");
    await addMember(t.db, { fingerprint: await fingerprint("elsewhere@example.org", KEY), name: "E", roles: { other: "chair" } });
    expect((await status(1, {}, "elsewhere@example.org")).status).toBe(403);
    expect(await count("status_events")).toBe(0);
    expect(await version()).toBe(1);
    expect((await status(1, { status: "tabled" }, CHAIR)).status).toBe(201);
    expect(await state()).toEqual({ status_id: "tabled", lock_state: "draft" });
  });

  it("refuses a status the set does not have, or one for the other kind of item, with 400", async () => {
    await seed();
    await prop("A.a1", 2, { parent: "A" });
    expect(await json(await status(1, { status: "nope" }))).toEqual({ error: "unknown-status" });
    expect(await json(await status(1, { status: "pending" }))).toEqual({ error: "unknown-status" });
    expect(await json(await status(2, { status: "on-hold" }))).toEqual({ error: "unknown-status" });
    expect((await status(2, { status: "pending" }, CHAIR)).status).toBe(201);
    expect(await count("status_events")).toBe(1);
  });

  it("answers 404 for a proposal that is missing or in another set, and 409 closed for one that is not open", async () => {
    await seed();
    expect((await status(9)).status).toBe(404);
    await t.db.prepare("UPDATE proposals SET state = 'withdrawn'").run();
    expect(await json(await status(1))).toEqual({ error: "closed" });
    expect(await count("status_events")).toBe(0);
  });

  it.each([
    ["an unknown field", { proposer: "X" }],
    ["no status", { status: undefined }],
    ["a bad set", { set: "BIRTHDAY-PARTY" }],
    ["a non-integer number", { number: "1" }],
    ["an unknown event", { event: "close" }],
    ["a multi-line note", { note: "a\nb" }],
    ["an empty note", { note: " " }],
    ["a too-long ballot", { ballot: "x".repeat(201) }],
    ["a NUL in the note", { note: "a\u0000b" }],
    ["a tally beside withoutObjection", { withoutObjection: true, tally: { yes: 1, no: 0, abstain: 0 } }],
    ["a roll beside withoutObjection", { withoutObjection: true, roll: [{ member: "Pat Member", vote: "yes" }] }],
    ["a negative tally", { tally: { yes: -1, no: 0, abstain: 0 } }],
    ["a fractional tally", { tally: { yes: 1.5, no: 0, abstain: 0 } }],
    ["an extra tally key", { tally: { yes: 1, no: 0, abstain: 0, maybe: 1 } }],
    ["a bad vote", { roll: [{ member: "Pat Member", vote: "maybe" }] }],
    [
      "the same member twice",
      {
        roll: [
          { member: "Pat Member", vote: "yes" },
          { member: "Pat Member", vote: "no" },
        ],
      },
    ],
    ["asAmended on an ordinary status", { asAmended: false }],
    ["an expectedRev on an ordinary status", { expectedRev: 1 }],
    ["a date long ago", { date: "1999-12-31" }],
    ["a tally nobody could have cast", { tally: { yes: 10_001, no: 0, abstain: 0 } }],
    ...["\u2028", "\u0085", "\u000b"].flatMap((ch): Array<[string, Record<string, unknown>]> => [
      [`U+${ch.charCodeAt(0).toString(16).padStart(4, "0")} in the note`, { note: `a${ch}b` }],
      [`U+${ch.charCodeAt(0).toString(16).padStart(4, "0")} in the ballot`, { ballot: `a${ch}b` }],
    ]),
    ["a real-looking but impossible date", { date: "2026-02-30" }],
    ["a date more than a day ahead", { date: "2026-11-19" }],
    ["a date that is not ISO", { date: "11/17/2026" }],
  ])("refuses %s with 400, writing nothing", async (_label, over) => {
    await seed();
    expect((await status(1, over as Record<string, unknown>)).status).toBe(400);
    expect(await count("status_events")).toBe(0);
    expect(await version()).toBe(1);
  });

  it.each([
    ["a day too far ahead", "2026-11-19"],
    ["too long ago", "1999-12-31"],
    ["not a date", "11/17/2026"],
  ])("names a date refused for being %s, so the form can say which field", async (_why, date) => {
    await seed();
    const res = await status(1, { date });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad-date" });
  });

  it("dates a consideration, reconsideration and release with the day the recorder gives", async () => {
    await seed();
    expect(
      (await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1, date: "2026-11-16" }, CHAIR))
        .status,
    ).toBe(201);
    expect(await lastEvent()).toMatchObject({ event_kind: "consider", recorded_date: "2026-11-16" });
    expect(
      (await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1, date: "2026-11-30" }, CHAIR))
        .status,
    ).toBe(400);
  });

  it("takes the decision date from the recorder, up to a day ahead for time zones", async () => {
    await seed();
    await status(1, { date: "2026-11-10" });
    expect(await lastEvent()).toMatchObject({ recorded_date: "2026-11-10" });
    expect((await status(1, { date: "2026-11-18" })).status).toBe(201);
  });
});

describe("POST /api/status: a decision records how it was decided", () => {
  const raw = (over: Record<string, unknown> = {}) =>
    call("/api/status", { set: "birthday-party", number: 1, event: "status", status: "recommended", expectedRev: 1, ...over }, CHAIR);
  it("answers with the id of the event it recorded, a decision and its reconsideration included", async () => {
    await seed();
    await status(1, { status: "on-hold", withoutObjection: true }, CHAIR);
    const decided = await json(await raw({ tally: { yes: 5, no: 1, abstain: 0 } }));
    expect(decided["event"]).toBe((await lastEvent())["id"]);
    const reconsidered = await json(
      await call(
        "/api/status",
        { set: "birthday-party", number: 1, event: "status", reconsidersEventId: decided["event"], note: "Moved and carried" },
        CHAIR,
      ),
    );
    expect(reconsidered["event"]).toBe((await lastEvent())["id"]);
  });
  it("refuses a decided status with no count, no roll and no 'without objection' (400 manner-required), and writes nothing", async () => {
    await seed();
    for (const over of [{}, { note: "i like eggs", ballot: "yes" }, { asAmended: true }]) {
      expect([(await raw(over)).status, await json(await raw(over))]).toEqual([400, { error: "manner-required" }]);
    }
    expect(await count("status_events")).toBe(0);
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "draft" });
  });
  it("refuses a count in which nobody voted, and a roll in which everyone is absent (no votes cast), unless it is by consent", async () => {
    await seed();
    const before = await count("status_events");
    for (const over of [
      { tally: { yes: 0, no: 0, abstain: 0 } },
      {
        roll: [
          { member: "Chris Chair", vote: "absent" },
          { member: "Pat Member", vote: "absent" },
        ],
      },
      { roll: [{ member: "Chris Chair", vote: "absent" }], tally: { yes: 5, no: 0, abstain: 0 } },
    ]) {
      expect(await json(await raw(over))).toEqual({ error: "manner-required" });
    }
    expect(await count("status_events")).toBe(before);
  });
  it("accepts a count of only abstentions", async () => {
    await seed();
    expect((await raw({ tally: { yes: 0, no: 0, abstain: 3 } })).status).toBe(201);
  });
  it("accepts a roll with one abstention and the rest absent", async () => {
    await seed();
    expect(
      (
        await raw({
          roll: [
            { member: "Chris Chair", vote: "abstain" },
            { member: "Pat Member", vote: "absent" },
          ],
        })
      ).status,
    ).toBe(201);
  });
  it("tells someone who may not record it that, not that nobody voted", async () => {
    await seed();
    expect(
      await json(
        await call(
          "/api/status",
          {
            set: "birthday-party",
            number: 1,
            event: "status",
            status: "recommended",
            expectedRev: 1,
            tally: { yes: 0, no: 0, abstain: 0 },
          },
          PAT,
        ),
      ),
    ).toEqual({ error: "forbidden" });
  });
  it("accepts a roll as the manner", async () => {
    await seed();
    expect((await raw({ roll: [{ member: "Chris Chair", vote: "yes" }] })).status).toBe(201);
  });
  it("accepts 'without objection' as the manner", async () => {
    await seed();
    expect((await raw({ withoutObjection: true })).status).toBe(201);
    expect(await lastEvent()).toMatchObject({ without_objection: 1, tally_json: null });
  });
  it("accepts a reported consensus as the manner, stored as its own manner and never as a count or consent", async () => {
    await seed();
    expect((await raw({ consensus: true })).status).toBe(201);
    expect(await lastEvent()).toMatchObject({
      event_kind: "status",
      status_id: "recommended",
      bound_rev: 1,
      consensus: 1,
      without_objection: 0,
      tally_json: null,
      roll_json: null,
    });
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });
  it("refuses a consensus beside any other manner, or on an event that decides nothing (400), and writes nothing", async () => {
    await seed();
    const tally = { yes: 0, no: 0, abstain: 0 };
    for (const over of [
      { consensus: true, withoutObjection: true },
      { consensus: true, tally },
      { consensus: true, tally: { yes: 2, no: 0, abstain: 0 } },
      { consensus: true, roll: [{ member: "Chris Chair", vote: "yes" }] },
      { consensus: "yes" },
    ]) {
      expect([over, (await raw(over)).status]).toEqual([over, 400]);
    }
    for (const over of [
      { event: "consider", status: undefined, expectedRev: 1 },
      { event: "return_to_drafting", status: undefined, expectedRev: undefined, note: "By consent" },
    ]) {
      expect((await raw({ consensus: true, ...over })).status).toBe(400);
    }
    expect(await count("status_events")).toBe(0);
  });
  it("accepts a consensus on an ordinary status, as withoutObjection is, and refuses it on a reconsideration", async () => {
    await seed();
    expect(
      (await call("/api/status", { set: "birthday-party", number: 1, event: "status", status: "on-hold", consensus: true }, CHAIR)).status,
    ).toBe(201);
    expect(await lastEvent()).toMatchObject({ consensus: 1 });
    expect((await raw({ consensus: true })).status).toBe(201);
    const decision = await lastEvent();
    expect(
      (
        await call(
          "/api/status",
          {
            set: "birthday-party",
            number: 1,
            event: "status",
            reconsidersEventId: (decision as { id: number }).id,
            note: "Revisit",
            consensus: true,
          },
          CHAIR,
        )
      ).status,
    ).toBe(400);
  });
  it("treats 'without objection: false' as no manner, and asks an amendment's decision for one too", async () => {
    await seed();
    expect(await json(await raw({ withoutObjection: false }))).toEqual({ error: "manner-required" });
    await prop("B", 2, { parent: "A" });
    const amend = (over: Record<string, unknown>) =>
      call("/api/status", { set: "birthday-party", number: 2, event: "status", status: "adopted", expectedRev: 1, ...over }, CHAIR);
    expect(await json(await amend({}))).toEqual({ error: "manner-required" });
    expect((await amend({ tally: { yes: 2, no: 1, abstain: 0 } })).status).toBe(201);
  });
  it("tells someone who may not record the decision that, not that a manner is missing", async () => {
    await seed();
    expect(
      await json(
        await call("/api/status", { set: "birthday-party", number: 1, event: "status", status: "recommended", expectedRev: 1 }, PAT),
      ),
    ).toEqual({ error: "forbidden" });
  });
  it("does not ask an ordinary status, a consider or a reconsideration for a manner", async () => {
    await seed();
    expect((await status(1, { status: "on-hold" })).status).toBe(201);
    expect((await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1 }, CHAIR)).status).toBe(201);
  });
});

describe("POST /api/status: a decision", () => {
  const decide = (over: Record<string, unknown> = {}, as = CHAIR) => status(1, { status: "recommended", expectedRev: 1, ...over }, as);

  it("binds the exact revision, locks the item as decided, and keeps the outcome the recorder entered", async () => {
    await seed();
    const res = await decide({ tally: { yes: 9, no: 3, abstain: 1 }, note: "As written" });
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ status: "recommended", lock: "decided" });
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
    expect(await lastEvent()).toMatchObject({
      event_kind: "status",
      bound_rev: 1,
      tally_json: JSON.stringify({ yes: 9, no: 3, abstain: 1 }),
      roll_json: null,
      without_objection: 0,
    });
  });

  it("needs the revision the recorder confirms, and refuses a stale one with 409 stale-revision", async () => {
    await seed();
    expect((await decide({ expectedRev: undefined })).status).toBe(400);
    await prop("A", 1, { rev: 2 });
    expect(await json(await decide())).toEqual({ error: "stale-revision" });
    expect(await count("status_events")).toBe(0);
    expect((await decide({ expectedRev: 2 })).status).toBe(201);
    expect(await lastEvent()).toMatchObject({ bound_rev: 2 });
  });

  it("takes a sheet opened before the chair only related alternatives as current, binding the newest revision", async () => {
    await seed();
    await t.db.batch([
      t.db.prepare(
        "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) SELECT set_id, proposal_id, 2, editor_name, 'relate', title, sections_json, blanks_json, '[]', condition_text, origin_text, report_number, changes_json, created_at FROM proposal_revisions WHERE proposal_id = 'A' AND rev = 1",
      ),
      t.db.prepare("UPDATE proposals SET current_rev = 2 WHERE id = 'A'"),
    ]);
    expect((await decide({ expectedRev: 1 })).status).toBe(201);
    expect(await lastEvent()).toMatchObject({ bound_rev: 2 });
  });

  it("lets a member record a decision the configuration opens to members", async () => {
    await seed();
    expect((await status(1, { status: "noted", expectedRev: 1 })).status).toBe(201);
    expect(await state()).toEqual({ status_id: "noted", lock_state: "decided" });
  });

  it("computes the tally from a roll call (absent counts toward none) and ignores a tally that disagrees", async () => {
    await seed();
    for (const [email, name] of [
      ["sam@example.org", "Sam Sitter"],
      ["ola@example.org", "Ola Out"],
    ] as const)
      await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { "birthday-party": "member" } });
    const roll = [
      { member: "Pat Member", vote: "yes" },
      { member: "Lee Member", vote: "yes" },
      { member: "Chris Chair", vote: "no" },
      { member: "Sam Sitter", vote: "abstain" },
      { member: "Ola Out", vote: "absent" },
    ];
    expect((await decide({ roll, tally: { yes: 5, no: 0, abstain: 0 } })).status).toBe(201);
    const e = await lastEvent();
    expect(JSON.parse(String(e["tally_json"]))).toEqual({ yes: 2, no: 1, abstain: 1 });
    expect(JSON.parse(String(e["roll_json"]))).toEqual(roll);
  });

  it("refuses a roll that names someone off the set's roster (members and the chair): an alternate, or a stranger", async () => {
    await seed();
    for (const name of ["Alex Alternate", "Nobody Known"])
      expect(
        await json(
          await decide({
            roll: [
              { member: "Pat Member", vote: "yes" },
              { member: name, vote: "no" },
            ],
          }),
        ),
      ).toEqual({ error: "unknown-member" });
    expect(await count("status_events")).toBe(0);
  });

  it("refuses a decision or a consideration whose base SHAs cannot be verified, writing nothing", async () => {
    await seed();
    await prop("A", 1, { rev: 2, baseShas: { bylaws: "a".repeat(64) } }); // written on a text this instance has no record of
    expect(await json(await decide({ expectedRev: 2 }))).toEqual({ error: "base-unavailable" });
    expect(await json(await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 2 }, CHAIR))).toEqual({
      error: "base-unavailable",
    });
    expect((await status(1, { status: "on-hold" })).status).toBe(201); // an ordinary status binds no wording
    expect(await count("status_events")).toBe(1);
  });

  it("records unanimous consent, with no tally or roll", async () => {
    await seed();
    expect((await decide({ withoutObjection: true })).status).toBe(201);
    expect(await lastEvent()).toMatchObject({ without_objection: 1, tally_json: null, roll_json: null });
  });

  it("marks a decision as amended when amendments were folded into the proposal, unless the recorder clears it", async () => {
    await seed();
    await prop("A.a1", 2, { parent: "A", state: "folded" });
    expect((await decide()).status).toBe(201);
    expect(await lastEvent()).toMatchObject({ as_amended: 1 });
    await t.reset();
    await seed();
    await prop("A.a1", 2, { parent: "A", state: "folded" });
    await decide({ asAmended: false });
    expect(await lastEvent()).toMatchObject({ as_amended: 0 });
  });

  it("does not mark a decision as amended for an amendment that was withdrawn rather than folded", async () => {
    await seed();
    await prop("A.a1", 2, { parent: "A", state: "withdrawn" });
    await decide();
    expect(await lastEvent()).toMatchObject({ as_amended: 0 });
  });

  it("refuses, with 409 decided, any later status, decision or consideration: only a reconsideration releases it", async () => {
    await seed();
    await decide();
    for (const over of [{ status: "on-hold" }, { status: "noted", expectedRev: 1 }])
      expect(await json(await status(1, over, CHAIR))).toEqual({ error: "decided" });
    expect(await json(await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1 }, CHAIR))).toEqual({
      error: "decided",
    });
    expect(await count("status_events")).toBe(1);
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });
});

describe("POST /api/status: formal consideration", () => {
  const consider = (over: Record<string, unknown> = {}, as = CHAIR) =>
    call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1, ...over }, as);
  const release = (over: Record<string, unknown> = {}, as = CHAIR) =>
    call(
      "/api/status",
      { set: "birthday-party", number: 1, event: "return_to_drafting", note: "Committee agreed by unanimous consent", ...over },
      as,
    );

  it("lets only the chair mark a revision under consideration, binding that revision and keeping the status", async () => {
    await seed();
    expect((await consider({}, PAT)).status).toBe(403);
    expect((await consider({}, ALT)).status).toBe(403);
    expect(await count("status_events")).toBe(0);
    const res = await consider();
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ status: "discussing", lock: "considering" });
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "considering" });
    expect(await lastEvent()).toMatchObject({
      event_kind: "consider",
      status_id: "discussing",
      bound_rev: 1,
      recorder_name: "Chris Chair",
    });
  });

  it("needs the confirmed revision, refuses a stale one, and refuses to begin twice", async () => {
    await seed();
    expect((await consider({ expectedRev: undefined })).status).toBe(400);
    await prop("A", 1, { rev: 2 });
    expect(await json(await consider())).toEqual({ error: "stale-revision" });
    expect((await consider({ expectedRev: 2 })).status).toBe(201);
    expect(await json(await consider({ expectedRev: 2 }))).toEqual({ error: "locked" });
    expect(await count("status_events")).toBe(1);
  });

  it("still takes an ordinary status and a decision while the wording is under consideration", async () => {
    await seed();
    await consider();
    expect((await status(1, { status: "on-hold" })).status).toBe(201);
    expect(await state()).toEqual({ status_id: "on-hold", lock_state: "considering" });
    expect((await status(1, { status: "recommended", expectedRev: 1 }, CHAIR)).status).toBe(201);
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });

  it("releases the pending wording on the chair's say-so, naming the bound revision and the authorization", async () => {
    await seed();
    await consider();
    expect((await release({}, PAT)).status).toBe(403);
    const res = await release();
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ lock: "draft" });
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "draft" });
    expect(await lastEvent()).toMatchObject({
      event_kind: "return_to_drafting",
      bound_rev: 1,
      note: "Committee agreed by unanimous consent",
    });
  });

  it("names the wording being voted on at the release, also when a fold wrote it since the vote opened", async () => {
    await seed();
    await consider();
    await prop("A", 1, { rev: 2 });
    await release();
    expect(await lastEvent()).toMatchObject({ bound_rev: 2 });
  });

  it("refuses a release with no authorization, when nothing is pending, and after a decision", async () => {
    await seed();
    expect((await release({ note: undefined })).status).toBe(400);
    expect(await json(await release())).toEqual({ error: "not-considering" });
    await consider();
    expect((await release({ note: " " })).status).toBe(400);
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    expect(await json(await release())).toEqual({ error: "decided" });
    expect(await count("status_events")).toBe(2);
  });

  const opened = async () => Number((await lastEvent())["id"]);

  it("closes only the vote it was drawn on: one closed and opened again meanwhile is another", async () => {
    await seed();
    await consider();
    expect(await json(await release({ opening: 999999, note: "x" }))).toEqual({ error: "not-considering" });
    const first = await opened();
    await release({ opening: first });
    expect(await json(await release({ opening: first }))).toEqual({ error: "not-considering" }); // a second send of the same press
    await consider();
    const second = await opened();
    expect(await json(await release({ opening: first }))).toEqual({ error: "not-considering" });
    expect(await state()).toMatchObject({ lock_state: "considering" });
    expect((await release({ opening: second })).status).toBe(201);
    expect(await count("status_events")).toBe(4);
  });

  it("counts a reopened decision and agreed wording as what the vote now stands on", async () => {
    await seed();
    await consider();
    const first = await opened();
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    await call(
      "/api/status",
      { set: "birthday-party", number: 1, event: "status", reconsidersEventId: await opened(), note: "New facts" },
      CHAIR,
    );
    const reopened = await opened();
    expect(await json(await release({ opening: first }))).toEqual({ error: "not-considering" });
    const text = BASE.replace("One.", "Eins.");
    const changes = [{ doc: "bylaws", baseSha: await sha(BASE), text }];
    const agreed = await call("/api/proposal/1/agree", { set: "birthday-party", expectedRev: 1, changes }, CHAIR);
    expect(agreed.status, await agreed.clone().text()).toBe(201);
    const agreement = await opened();
    expect(await json(await release({ opening: reopened }))).toEqual({ error: "not-considering" });
    // A status that decides nothing, or a hold, opens no vote.
    await status(1, { status: "on-hold" });
    expect((await release({ opening: agreement })).status).toBe(201);
  });

  it("takes the vote's number on a close alone, and only as a number", async () => {
    await seed();
    await consider();
    const opening = await opened();
    for (const bad of [0, -1, 1.5, String(opening), null]) expect((await release({ opening: bad })).status, String(bad)).toBe(400);
    expect((await consider({ opening })).status).toBe(400);
    expect((await status(1, { status: "recommended", expectedRev: 1, opening }, CHAIR)).status).toBe(400);
    expect(await count("status_events")).toBe(1);
  });

  it("takes no tally, roll, ballot or status on a consideration event", async () => {
    await seed();
    for (const over of [{ tally: { yes: 1, no: 0, abstain: 0 } }, { ballot: "x" }, { status: "on-hold" }, { reconsidersEventId: 1 }])
      expect((await consider(over)).status).toBe(400);
    expect(await count("status_events")).toBe(0);
  });
});

describe("POST /api/status: reconsideration", () => {
  const decide = (n = 1, as = CHAIR) => status(n, { status: n === 1 ? "recommended" : "noted", expectedRev: 1 }, as);
  const reconsider = (id: unknown, over: Record<string, unknown> = {}, as = CHAIR, n = 1) =>
    call(
      "/api/status",
      { set: "birthday-party", number: n, event: "status", reconsidersEventId: id, note: "Motion to reconsider carried", ...over },
      as,
    );
  const eventId = async (n: number) =>
    (
      await one<{ id: number }>(
        "SELECT e.id FROM status_events e JOIN proposals p ON p.set_id = e.set_id AND p.id = e.proposal_id WHERE p.number = ? ORDER BY e.id DESC LIMIT 1",
        n,
      )
    ).id;

  it("puts the question before the committee again on the same wording, as it stood before the vote, keeping the decision in the history", async () => {
    await seed();
    await decide();
    const id = await eventId(1);
    const res = await reconsider(id);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ status: "discussing", lock: "considering" });
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "considering" });
    expect(await lastEvent()).toMatchObject({
      event_kind: "status",
      status_id: "recommended",
      reconsiders_event_id: id,
      bound_rev: null,
      note: "Motion to reconsider carried",
    });
    expect(await count("status_events")).toBe(2);
    expect((await status(1, { status: "on-hold" })).status).toBe(201); // recordable again, still under consideration
    expect(await state()).toEqual({ status_id: "on-hold", lock_state: "considering" });
  });

  it("is not a draft: only closing the vote releases it, naming the wording the reconsidered decision bound", async () => {
    await seed();
    await decide();
    await reconsider(await eventId(1));
    expect(await json(await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1 }, CHAIR))).toEqual({
      error: "locked",
    });
    const res = await call(
      "/api/status",
      { set: "birthday-party", number: 1, event: "return_to_drafting", note: "Committee agreed by unanimous consent" },
      CHAIR,
    );
    expect(res.status).toBe(201);
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "draft" });
    expect(await lastEvent()).toMatchObject({ event_kind: "return_to_drafting", bound_rev: 1 });
  });

  it("can be decided again on the reopened wording", async () => {
    await seed();
    await decide();
    await reconsider(await eventId(1));
    expect((await status(1, { status: "recommended", expectedRev: 1 }, CHAIR)).status).toBe(201);
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });

  it("is the chair's to record", async () => {
    await seed();
    await decide();
    expect((await reconsider(await eventId(1), {}, PAT)).status).toBe(403);
    expect((await reconsider(await eventId(1), {}, ALT)).status).toBe(403);
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
  });

  it("refuses an event of another proposal, or one that does not exist, the same way, writing nothing", async () => {
    await seed();
    await prop("B", 2);
    await decide();
    await decide(2);
    const other = await eventId(2);
    expect(await json(await reconsider(other))).toEqual({ error: "unknown-event" });
    expect(await json(await reconsider(9999))).toEqual({ error: "unknown-event" });
    expect(await count("status_events")).toBe(2);
    expect(await state("A")).toEqual({ status_id: "recommended", lock_state: "decided" });
    expect(await state("B")).toEqual({ status_id: "noted", lock_state: "decided" });
  });

  it("refuses an event that is not the decision that stands, and an item with no decision", async () => {
    await seed();
    await status(1, { status: "on-hold" });
    const ordinary = await eventId(1);
    expect(await json(await reconsider(ordinary))).toEqual({ error: "not-standing" });
    await decide();
    const decision = await eventId(1);
    await reconsider(decision);
    expect(await json(await reconsider(decision))).toEqual({ error: "not-standing" }); // already reconsidered
    expect(await count("status_events")).toBe(3);
  });

  it("needs the committee's authorization as its note", async () => {
    await seed();
    await decide();
    const id = await eventId(1);
    for (const note of [undefined, " "]) expect((await reconsider(id, { note })).status).toBe(400);
    expect(await count("status_events")).toBe(1);
  });

  it("takes no status of its own, and no tally, roll or consent record", async () => {
    await seed();
    await decide();
    const id = await eventId(1);
    for (const over of [
      { status: "on-hold" },
      { tally: { yes: 1, no: 0, abstain: 0 } },
      { withoutObjection: true },
      { expectedRev: 1 },
      { reconsidersEventId: "1" },
      { reconsidersEventId: 0 },
      { reopens: 1 },
      { reopens: [0] },
      { reopens: [2, 2] },
    ])
      expect((await reconsider(id, over)).status).toBe(400);
    expect(await count("status_events")).toBe(1);
  });
});

describe("POST /api/status: amendments under consideration", () => {
  const consider = (n: number, as = CHAIR) =>
    call("/api/status", { set: "birthday-party", number: n, event: "consider", expectedRev: 1 }, as);
  const adopt = (n: number) => status(n, { status: "adopted", expectedRev: 1 }, CHAIR);
  const seedAmendments = async () => {
    await seed();
    await prop("A.a1", 2, { parent: "A" });
    await prop("A.a2", 3, { parent: "A" });
  };

  it("takes any number of amendments to the same wording under consideration at once", async () => {
    await seedAmendments();
    expect((await consider(2)).status).toBe(201);
    expect((await consider(3)).status).toBe(201);
    expect(await state("A.a2")).toEqual({ status_id: "pending", lock_state: "considering" });
  });

  it("takes a secondary amendment under consideration before its primary", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    expect((await consider(4)).status).toBe(201);
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
  });

  it("refuses to decide an item while an amendment to it is under consideration, and lets an ordinary status through", async () => {
    await seedAmendments();
    await consider(2);
    expect(await json(await status(1, { status: "recommended", expectedRev: 1 }, CHAIR))).toEqual({ error: "amendment-pending" });
    expect((await status(1, { status: "on-hold" })).status).toBe(201);
    expect(await state()).toEqual({ status_id: "on-hold", lock_state: "draft" });
    await adopt(2);
    expect((await status(1, { status: "recommended", expectedRev: 1 }, CHAIR)).status).toBe(201);
  });

  it("refuses a result on an amendment below a standing decision until its vote is opened, also when that decision lands after the check", async () => {
    await seedAmendments();
    const decided = () => status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const raced = await status(
      2,
      { status: "adopted", expectedRev: 1 },
      CHAIR,
      deps({
        db: afterRead((sql) => sql.startsWith("SELECT id, event_kind, status_id, reconsiders_event_id FROM status_events"), decided),
      }),
    );
    expect([raced.status, await json(raced)]).toEqual([409, { error: "parent-decided" }]);
    expect(await json(await adopt(2))).toEqual({ error: "parent-decided" });
    expect((await status(2, { status: "pending" }, CHAIR)).status).toBe(201);
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
  });

  it("reconsiders an amendment while another to the same wording is under consideration", async () => {
    await seedAmendments();
    await adopt(2);
    const decision = (await one<{ id: number }>("SELECT id FROM status_events WHERE event_kind = 'status' ORDER BY id DESC LIMIT 1")).id;
    await consider(3);
    expect(
      (
        await call(
          "/api/status",
          { set: "birthday-party", number: 2, event: "status", reconsidersEventId: decision, note: "Committee agreed to reopen it" },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "considering" });
  });

  const lastDecision = async (id: string) =>
    (
      await one<{ id: number }>(
        "SELECT id FROM status_events WHERE proposal_id = ? AND event_kind = 'status' AND reconsiders_event_id IS NULL ORDER BY id DESC LIMIT 1",
        id,
      )
    ).id;
  /** `reopens`: the decisions above that the chair was shown. */
  const reconsider = (n: number, decision: number, reopens: number[] = [], d?: WriteDeps) =>
    call(
      "/api/status",
      { set: "birthday-party", number: n, event: "status", reconsidersEventId: decision, note: "Committee agreed to reopen it", reopens },
      CHAIR,
      d,
    );
  const reopenCount = async () =>
    (await one<{ n: number }>("SELECT count(*) AS n FROM status_events WHERE reconsiders_event_id IS NOT NULL")).n;
  const ANCESTOR_EVENTS = (sql: string) => sql.startsWith("SELECT id, event_kind, status_id, reconsiders_event_id FROM status_events");

  it("reopens the proposal's decision too when an amendment to a decided proposal is reconsidered, with the same note", async () => {
    await seedAmendments();
    await adopt(2);
    const decision = await lastDecision("A.a1");
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const proposalDecision = await lastDecision("A");
    expect((await reconsider(2, decision, [proposalDecision])).status).toBe(201);
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "considering" });
    expect(await state("A")).toEqual({ status_id: "discussing", lock_state: "considering" });
    expect(
      await one("SELECT note, recorder_name FROM status_events WHERE proposal_id = 'A' AND reconsiders_event_id = ?", proposalDecision),
    ).toEqual({ note: "Committee agreed to reopen it", recorder_name: expect.any(String) });
  });

  it.each(["folded", "withdrawn", "cycle-closed"])(
    "reopens nothing below a %s amendment, at the check or at the commit",
    async (closed) => {
      await seedAmendments();
      await prop("A.a1.a1", 4, { parent: "A.a1" });
      await prop("A.a1.a2", 5, { parent: "A.a1" });
      await adopt(4);
      const decision = await lastDecision("A.a1.a1");
      const close = async () => void (await t.db.prepare("UPDATE proposals SET state = ? WHERE id = 'A.a1'").bind(closed).run());
      const racing = afterRead(ANCESTOR_EVENTS, close);
      expect(await json(await reconsider(4, decision, [], deps({ db: racing })))).toEqual({ error: "parent-closed" });
      expect(await json(await reconsider(4, decision))).toEqual({ error: "parent-closed" });
      expect(await json(await considerWith(5))).toEqual({ error: "parent-closed" });
      expect(await state("A.a1.a1")).toEqual({ status_id: "adopted", lock_state: "decided" });
      expect(await state("A.a1.a2")).toEqual({ status_id: "pending", lock_state: "draft" });
    },
  );

  it("reopens every decided level above a reconsidered second-level amendment", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await adopt(4);
    const decision = await lastDecision("A.a1.a1");
    await adopt(2);
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    expect((await reconsider(4, decision, [await lastDecision("A.a1"), await lastDecision("A")])).status).toBe(201);
    expect(await reopenCount()).toBe(3);
    for (const [id, status_id] of [
      ["A.a1.a1", "pending"],
      ["A.a1", "pending"],
      ["A", "discussing"],
    ])
      expect(await state(id)).toEqual({ status_id, lock_state: "considering" });
  });

  it("reopens only the decided levels, leaving an undecided one between as it was", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await adopt(4);
    const decision = await lastDecision("A.a1.a1");
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    expect((await reconsider(4, decision, [await lastDecision("A")])).status).toBe(201);
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
    expect(await state("A")).toEqual({ status_id: "discussing", lock_state: "considering" });
  });

  it("refuses whole a reconsideration when the proposal was decided between the check and the commit: the chair never confirmed reopening it", async () => {
    await seedAmendments();
    await adopt(2);
    const decision = await lastDecision("A.a1");
    const racing = afterRead(ANCESTOR_EVENTS, async () => void (await status(1, { status: "recommended", expectedRev: 1 }, CHAIR)));
    expect(await json(await reconsider(2, decision, [], deps({ db: racing })))).toEqual({ error: "reopen-changed" });
    expect(await reopenCount()).toBe(0);
    expect(await state("A.a1")).toEqual({ status_id: "adopted", lock_state: "decided" });
    expect(await state("A")).toEqual({ status_id: "recommended", lock_state: "decided" });
  });

  it("refuses whole a reconsideration when the proposal's decision was replaced between the check and the commit", async () => {
    await seedAmendments();
    await adopt(2);
    const decision = await lastDecision("A.a1");
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const proposalDecision = await lastDecision("A");
    const racing = afterRead(ANCESTOR_EVENTS, async () => {
      await reconsider(1, proposalDecision);
      await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    });
    expect(await json(await reconsider(2, decision, [proposalDecision], deps({ db: racing })))).toEqual({ error: "reopen-changed" });
    expect(await reopenCount()).toBe(1); // the racing reconsideration's own
    expect(await state("A.a1")).toEqual({ status_id: "adopted", lock_state: "decided" });
    expect(await state("A")).toEqual({ status_id: "recommended", lock_state: "decided" });
  });

  it("refuses whole a reconsideration whose confirmed list no longer matches when it is sent: a decision above appeared, or was replaced", async () => {
    await seedAmendments();
    await adopt(2);
    const decision = await lastDecision("A.a1");
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR); // after the chair was shown nothing above
    expect(await json(await reconsider(2, decision, []))).toEqual({ error: "reopen-changed" });
    const shown = await lastDecision("A");
    await reconsider(1, shown);
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    expect(await json(await reconsider(2, decision, [shown]))).toEqual({ error: "reopen-changed" });
    expect(await state("A.a1")).toEqual({ status_id: "adopted", lock_state: "decided" });
    expect((await reconsider(2, decision, [await lastDecision("A")])).status).toBe(201); // confirmed again on the updated list
    expect(await state("A")).toEqual({ status_id: "discussing", lock_state: "considering" });
  });

  const considerWith = (n: number, note?: string, reopens: number[] = [], d?: WriteDeps) =>
    call(
      "/api/status",
      { set: "birthday-party", number: n, event: "consider", expectedRev: 1, ...(note !== undefined && { note }), reopens },
      CHAIR,
      d,
    );

  it("needs a note to put an amendment under consideration while the wording it amends is decided, at any level", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    expect(await json(await considerWith(2))).toEqual({ error: "parent-decided" });
    expect(await json(await considerWith(4))).toEqual({ error: "parent-decided" });
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
    expect(await state("A")).toEqual({ status_id: "recommended", lock_state: "decided" });
  });

  it("puts a new amendment under consideration and reopens the decided proposal in one write, with the same note", async () => {
    await seedAmendments();
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const proposalDecision = await lastDecision("A");
    expect(await json(await considerWith(2, "Committee agreed to take it up"))).toEqual({ error: "reopen-changed" }); // shown nothing above
    expect((await considerWith(2, "Committee agreed to take it up", [proposalDecision])).status).toBe(201);
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "considering" });
    expect(await state("A")).toEqual({ status_id: "discussing", lock_state: "considering" });
    expect(await one("SELECT note FROM status_events WHERE proposal_id = 'A' AND reconsiders_event_id = ?", proposalDecision)).toEqual({
      note: "Committee agreed to take it up",
    });
  });

  it("reopens every decided level above a second-level amendment it puts under consideration", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await adopt(2);
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    expect(await json(await considerWith(4, "Committee agreed to take it up", [await lastDecision("A")]))).toEqual({
      error: "reopen-changed",
    }); // one level missing
    expect(await reopenCount()).toBe(0);
    expect((await considerWith(4, "Committee agreed to take it up", [await lastDecision("A.a1"), await lastDecision("A")])).status).toBe(
      201,
    );
    expect(await reopenCount()).toBe(2);
    for (const [id, status_id] of [
      ["A.a1.a1", "pending"],
      ["A.a1", "pending"],
      ["A", "discussing"],
    ])
      expect(await state(id)).toEqual({ status_id, lock_state: "considering" });
  });

  it("refuses an amendment with no note when its proposal was decided between the check and the commit", async () => {
    await seedAmendments();
    const racing = afterRead(ANCESTOR_EVENTS, async () => void (await status(1, { status: "recommended", expectedRev: 1 }, CHAIR)));
    expect(await json(await considerWith(2, undefined, [], deps({ db: racing })))).toEqual({ error: "parent-decided" });
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
  });

  it("refuses whole a consideration with a note when the proposal was decided between the check and the commit", async () => {
    await seedAmendments();
    const racing = afterRead(ANCESTOR_EVENTS, async () => void (await status(1, { status: "recommended", expectedRev: 1 }, CHAIR)));
    expect(await json(await considerWith(2, "Committee agreed to take it up", [], deps({ db: racing })))).toEqual({
      error: "reopen-changed",
    });
    expect(await reopenCount()).toBe(0);
    expect(await state("A")).toEqual({ status_id: "recommended", lock_state: "decided" });
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
  });

  it("refuses whole a consideration when the proposal's decision was replaced between the check and the commit", async () => {
    await seedAmendments();
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const shown = await lastDecision("A");
    const racing = afterRead(ANCESTOR_EVENTS, async () => {
      await reconsider(1, shown);
      await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    });
    expect(await json(await considerWith(2, "Committee agreed to take it up", [shown], deps({ db: racing })))).toEqual({
      error: "reopen-changed",
    });
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
    expect(await state("A")).toEqual({ status_id: "recommended", lock_state: "decided" });
  });

  it("refuses whole when a decision the chair was shown stopped standing: reconsidered above, not decided again", async () => {
    await seedAmendments();
    await adopt(2);
    const decision = await lastDecision("A.a1");
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const shown = await lastDecision("A");
    await reconsider(1, shown);
    expect(await json(await reconsider(2, decision, [shown]))).toEqual({ error: "reopen-changed" });
    expect(await json(await considerWith(3, "Committee agreed to take it up", [shown]))).toEqual({ error: "reopen-changed" });
    expect(await reopenCount()).toBe(1);
    expect(await state("A.a1")).toEqual({ status_id: "adopted", lock_state: "decided" });
    expect(await state("A.a2")).toEqual({ status_id: "pending", lock_state: "draft" });
  });

  it("refuses whole when a status's decided flag changed in the set's config between the check and the commit", async () => {
    await seedAmendments();
    await adopt(2);
    const decision = await lastDecision("A.a1");
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const shown = await lastDecision("A");
    const undecide = afterRead(
      ANCESTOR_EVENTS,
      async () =>
        void (await t.db
          .prepare("UPDATE sets SET config_json = ? WHERE id = 'birthday-party'")
          .bind(JSON.stringify({ statuses: STATUSES.map((x) => (x.id === "recommended" ? { ...x, decided: false } : x)) }))
          .run()),
    );
    expect(await json(await reconsider(2, decision, [shown], deps({ db: undecide })))).toEqual({ error: "reopen-changed" });
    expect(await reopenCount()).toBe(0);
  });

  it("takes the confirmed decisions in any order", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await adopt(2);
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    expect((await considerWith(4, "Committee agreed to take it up", [await lastDecision("A"), await lastDecision("A.a1")])).status).toBe(
      201,
    );
    expect(await reopenCount()).toBe(2);
  });

  it("accepts the decisions the app shows from the snapshot, nearest first, after a reconsideration and a new decision above", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await adopt(2);
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    await reconsider(1, await lastDecision("A"));
    await status(1, { status: "recommended", expectedRev: 1 }, CHAIR);
    const set = (await assembleSnapshot(t.db)).sets.find((x) => x.id === "birthday-party")!;
    const shown: number[] = [];
    for (
      let q = ownParent(
        set,
        set.proposals.find((x) => x.id === "A.a1.a1")!,
      );
      q;
      q = ownParent(set, q)
    ) {
      const d = shownStanding(set, q);
      if (d) shown.push(Number(d.id));
    }
    expect(shown).toEqual([await lastDecision("A.a1"), await lastDecision("A")]);
    expect((await considerWith(4, "Committee agreed to take it up", shown)).status).toBe(201);
  });

  it.each([
    ["a list on an ordinary status", { event: "status", status: "on-hold", reopens: [] }],
    ["a list on a release", { event: "return_to_drafting", note: "Reopened", reopens: [] }],
    ["a list that is not one", { event: "consider", expectedRev: 1, reopens: "1" }],
    ["an id that is not one", { event: "consider", expectedRev: 1, reopens: [1.5] }],
    ["a repeated id", { event: "consider", expectedRev: 1, reopens: [3, 3] }],
    [
      "more ids than levels an amendment may have",
      { event: "consider", expectedRev: 1, reopens: Array.from({ length: 11 }, (_, i) => i + 1) },
    ],
  ])("refuses %s as a bad request", async (_, over) => {
    await seedAmendments();
    expect((await call("/api/status", { set: "birthday-party", number: 2, ...over }, CHAIR)).status).toBe(400);
  });

  it("refuses to decide a proposal while an amendment two levels below is under consideration, the one between a draft", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await consider(4);
    expect(await json(await status(1, { status: "recommended", expectedRev: 1 }, CHAIR))).toEqual({ error: "amendment-pending" });
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "draft" });
  });

  it("refuses a decision when an amendment two levels below was put under consideration between the check and the commit", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    const racing = afterRead(
      (sql) => sql.startsWith("WITH RECURSIVE d(id)"),
      async () => void (await consider(4)),
    );
    expect(await json(await status(1, { status: "recommended", expectedRev: 1 }, CHAIR, deps({ db: racing })))).toEqual({
      error: "amendment-pending",
    });
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "draft" });
  });

  it("refuses to decide a first-level amendment while an amendment to it is under consideration, though its proposal is a draft", async () => {
    await seedAmendments();
    await prop("A.a1.a1", 4, { parent: "A.a1" });
    await consider(4);
    expect(await json(await status(2, { status: "adopted", expectedRev: 1 }, CHAIR))).toEqual({ error: "amendment-pending" });
    expect(await state("A.a1")).toEqual({ status_id: "pending", lock_state: "draft" });
  });

  it("refuses a decision when an amendment to the item was put under consideration between the check and the commit", async () => {
    await seedAmendments();
    const racing = afterRead(
      (sql) => sql.startsWith("WITH RECURSIVE d(id)"),
      async () => void (await consider(2)),
    );
    const res = await status(1, { status: "recommended", expectedRev: 1 }, CHAIR, deps({ db: racing }));
    expect(await json(res)).toEqual({ error: "amendment-pending" });
    expect(await state()).toEqual({ status_id: "discussing", lock_state: "draft" });
  });
});

describe("POST /api/status: races", () => {
  it("refuses with the reason when a decision landed between the check and the commit", async () => {
    await seed();
    const racing = afterRead(EVENTS_READ, async () => void (await status(1, { status: "recommended", expectedRev: 1 }, CHAIR)));
    const res = await status(1, { status: "on-hold" }, PAT, deps({ db: racing }));
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: "decided" });
    expect(await state()).toEqual({ status_id: "recommended", lock_state: "decided" });
    expect(await count("status_events")).toBe(1);
  });

  it("refuses a decision whose revision moved between the check and the commit", async () => {
    await seed();
    const racing = afterRead(EVENTS_READ, async () => void (await prop("A", 1, { rev: 2 })));
    const res = await status(1, { status: "recommended", expectedRev: 1 }, CHAIR, deps({ db: racing }));
    expect(await json(res)).toEqual({ error: "stale-revision" });
    expect(await count("status_events")).toBe(0);
  });

  it("refuses a recorder who was removed between the check and the commit with 403, writing nothing", async () => {
    await seed();
    const racing = afterRead(EVENTS_READ, removeMember(PAT));
    const res = await status(1, { status: "on-hold" }, PAT, deps({ db: racing }));
    expect(res.status).toBe(403);
    expect(await count("status_events")).toBe(0);
    expect(await version()).toBe(1);
  });

  it("refuses a chair made a member between the check and the commit, for a status that names no role", async () => {
    await seed();
    const demote = async () =>
      void (await t.db
        .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
        .bind(await fingerprint(CHAIR, KEY))
        .run());
    const res = await status(1, { status: "discussing" }, CHAIR, deps({ db: afterRead(EVENTS_READ, demote) }));
    expect(res.status).toBe(403);
    expect(await count("status_events")).toBe(0);
  });

  it("refuses a status recorded on a proposal withdrawn between the check and the commit", async () => {
    await seed();
    const racing = afterRead(EVENTS_READ, async () => void (await t.db.prepare("UPDATE proposals SET state = 'withdrawn'").run()));
    const res = await status(1, { status: "on-hold" }, PAT, deps({ db: racing }));
    expect(await json(res)).toEqual({ error: "closed" });
    expect(await count("status_events")).toBe(0);
  });

  it("gives every one of several simultaneous consider requests its own outcome: one wins, the rest are refused", async () => {
    await seed();
    const results = await Promise.all(
      [1, 2, 3, 4].map(() => call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1 }, CHAIR)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect(await count("status_events")).toBe(1);
  });
});
