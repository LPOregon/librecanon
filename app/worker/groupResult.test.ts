// POST /api/status-group and /undo (SPEC §5, Several at once): one result for several proposals, on all of them or on none.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { standingDecision } from "../core/decision";
import { fingerprint } from "../core/members";
import { assembleSnapshot } from "./snapshot";
import { addMember, addProposal, addSet, setDocument, type SeedProposal } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());
const { call, deps } = writeKit(() => t.db);
/** A D1 that runs `action` once, just before the batch that records: what lands between the check and its commit. */
const beforeWrite = (action: () => Promise<unknown>): typeof t.db => {
  let writing = false;
  let fired = false;
  return {
    ...t.db,
    prepare: (sql) => {
      if (sql.startsWith("INSERT INTO status_events")) writing = true;
      return t.db.prepare(sql);
    },
    batch: async (statements) => {
      if (writing && !fired) {
        fired = true;
        await action();
      }
      return t.db.batch(statements);
    },
  };
};

const PAT = "pat@example.org";
const CHAIR = "chair@example.org";
const OTHER = "other@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "on-hold", label: "On hold", applies_to: ["proposal"] },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true },
  { id: "not-recommended", label: "Not recommended", applies_to: ["proposal"], decided: true },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true },
];
const prop = (id: string, number: number, over: Partial<SeedProposal> = {}) =>
  addProposal(t.db, {
    id,
    number,
    changes: { bylaws: BASE.replace("One.", `${id}.`) },
    status: over.parent ? "pending" : "discussing",
    ...over,
  });
beforeEach(async () => {
  await addSet(t.db, "birthday-party", { cycle: "2027", statuses: STATUSES });
  await addSet(t.db, "other", { cycle: "2027", statuses: STATUSES });
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  for (const [email, name, roles] of [
    [PAT, "Pat Member", { "birthday-party": "member" }],
    [CHAIR, "Chris Chair", { "birthday-party": "chair" }],
    [OTHER, "Olive Other", { other: "chair" }],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles });
  for (const [i, id] of ["A", "B", "C"].entries()) await prop(id, i + 1);
});

const items = (...numbers: number[]) => numbers.map((number) => ({ number, expectedRev: 1 }));
/** As the bar sends it: each item with the newest event the chair's page shows on it, unless a test says what that was. */
const seen = async (i: Record<string, unknown>) => {
  const newest =
    "SELECT COALESCE(MAX(e.id), 0) AS id FROM status_events e JOIN proposals p ON p.set_id = e.set_id AND p.id = e.proposal_id";
  const row = await t.db.prepare(`${newest} WHERE p.set_id = 'birthday-party' AND p.number = ?`).bind(i["number"]).first<{ id: number }>();
  return { last: row!.id, ...i };
};
const record = async (body: Record<string, unknown> = {}, as = CHAIR, d = deps()) => {
  const listed = await Promise.all(((body["items"] ?? items(1, 2, 3)) as Array<Record<string, unknown>>).map(seen));
  const full = { set: "birthday-party", status: "recommended", withoutObjection: true, ...body, items: listed };
  return call("/api/status-group", full, as, d);
};
const undo = (group: number, as = CHAIR, d = deps()) => call("/api/status-group/undo", { set: "birthday-party", group }, as, d);
const events = async () =>
  (
    await t.db
      .prepare("SELECT id, proposal_id, status_id, group_event_id, reconsiders_event_id, note FROM status_events ORDER BY id")
      .all<{ id: number; proposal_id: string; status_id: string; group_event_id: number | null; note: string | null }>()
  ).results;
const states = async () =>
  (await t.db.prepare("SELECT id, status_id, lock_state FROM proposals WHERE number IS NOT NULL ORDER BY number").all()).results.map((r) =>
    Object.values(r as object).join(" "),
  );
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
const set = async () => (await assembleSnapshot(t.db, {})).sets.find((s) => s.id === "birthday-party")!;
/** Refused, and the record is exactly as it was. */
const writesNothing = async (act: () => Promise<Response>, status: number, body: unknown) => {
  const before = [await events(), await states(), await version()];
  const res = await act();
  expect([res.status, await json(res)]).toEqual([status, body]);
  expect([await events(), await states(), await version()]).toEqual(before);
};

describe("one result for several", () => {
  it("gives each proposal its own event, all naming the first, in one version", async () => {
    const before = await version();
    const res = await record({ note: "Together." });
    expect(res.status).toBe(201);
    expect(await version()).toBe(before + 1);
    const rows = await events();
    expect(rows.map((e) => [e.proposal_id, e.status_id, e.note])).toEqual(["A", "B", "C"].map((id) => [id, "recommended", "Together."]));
    expect(rows.map((e) => e.group_event_id)).toEqual([null, rows[0]!.id, rows[0]!.id]);
    expect(await states()).toEqual(["A recommended decided", "B recommended decided", "C recommended decided"]);
    const now = await set();
    expect(now.proposals.map((p) => standingDecision(now, p)?.together)).toEqual([
      { group: String(rows[0]!.id), with: ["B", "C"] },
      { group: String(rows[0]!.id), with: ["A", "C"] },
      { group: String(rows[0]!.id), with: ["A", "B"] },
    ]);
  });
  it("does not touch the group of an earlier result, on the same proposals or on others", async () => {
    await prop("D", 4);
    await prop("E", 5);
    await record({ items: items(4, 5) });
    await record();
    const [first] = await events();
    await undo((await events())[2]!.id);
    await record({ status: "not-recommended" });
    const rows = await events();
    // D and E; A, B and C; their three reopenings; A, B and C again.
    expect(rows.map((e) => e.proposal_id).join("")).toBe("DEABCABCABC");
    const [d, a, again] = [first!.id, rows[2]!.id, rows[8]!.id];
    expect(rows.map((e) => e.group_event_id)).toEqual([null, d, null, a, a, null, null, null, null, again, again]);
  });
  it("marks as amended only the one with a folded amendment", async () => {
    await prop("A.a1", 4, { parent: "A", state: "folded" });
    await record();
    const now = await set();
    expect(now.proposals.filter((p) => !p.parentId).map((p) => standingDecision(now, p)?.asAmended)).toEqual([true, undefined, undefined]);
  });

  it.each([
    ["a member", PAT],
    ["another set's chair", OTHER],
  ])("refuses %s", async (_, as) => {
    await writesNothing(() => record({}, as), 403, { error: "forbidden" });
  });
  it.each<[string, Record<string, unknown>]>([
    ["one item", { items: items(1) }],
    ["the same item twice", { items: items(1, 1) }],
    ["more than 40", { items: Array.from({ length: 41 }, (_, i) => ({ number: i + 1, expectedRev: 1 })) }],
    ["an item with no revision", { items: [{ number: 1 }, { number: 2 }] }],
    ["an item with something else in it", { items: items(1, 2).map((i) => ({ ...i, note: "x" })) }],
    ["two manners", { consensus: true }],
    ["a count beside a consent", { tally: { yes: 1, no: 0, abstain: 0 } }],
    ["a note of two lines", { note: "a\nb" }],
  ])("refuses %s", async (_, body) => {
    await writesNothing(() => record(body), 400, { error: "bad-request" });
  });
  it("needs a manner, a deciding status and proposals that exist", async () => {
    await writesNothing(() => record({ withoutObjection: false }), 400, { error: "manner-required" });
    await writesNothing(() => record({ withoutObjection: undefined, tally: { yes: 0, no: 0, abstain: 0 } }), 400, {
      error: "manner-required",
    });
    for (const status of ["on-hold", "adopted", "nope"]) await writesNothing(() => record({ status }), 400, { error: "unknown-status" });
    await writesNothing(() => record({ items: items(1, 9) }), 404, { error: "not-found" });
    await writesNothing(() => record({ date: "1999-01-01" }), 400, { error: "bad-date" });
  });
  it("records nothing when the text one was written on cannot be found, and names it", async () => {
    await prop("B", 2, { rev: 2, baseShas: { bylaws: "a".repeat(64) } });
    const read = [...items(1, 3), { number: 2, expectedRev: 2 }];
    await writesNothing(() => record({ items: read }), 409, { error: "base-unavailable", problems: ["B"] });
  });
  it("never takes an amendment", async () => {
    await prop("A.a1", 4, { parent: "A" });
    await writesNothing(() => record({ items: items(2, 4) }), 400, { error: "bad-request" });
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      "is decided",
      () =>
        call(
          "/api/status",
          { set: "birthday-party", number: 2, event: "status", status: "recommended", expectedRev: 1, consensus: true },
          CHAIR,
        ),
    ],
    ["is withdrawn", () => t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'B'").run()],
    ["has an amendment being voted on", () => prop("B.a1", 4, { parent: "B", lock: "considering" })],
    [
      "is a declared minority report",
      () =>
        t.db
          .prepare(
            "INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'B', 'B', '2026-11-17')",
          )
          .run(),
    ],
  ])("records nothing when one of them %s, and names it", async (_, act) => {
    await act();
    await writesNothing(() => record(), 409, { error: "group-changed", problems: ["B"] });
  });
  it("records nothing when the wording of one moved on, unless only its title did", async () => {
    await prop("B", 2, { rev: 2 });
    await writesNothing(() => record(), 409, { error: "group-changed", problems: ["B"] });
    // A revision the chair cannot have seen is no better.
    await writesNothing(() => record({ items: [...items(1, 3), { number: 2, expectedRev: 3 }] }), 409, {
      error: "group-changed",
      problems: ["B"],
    });
    await t.db.prepare("UPDATE proposal_revisions SET reason = 'title' WHERE proposal_id = 'B' AND rev = 2").run();
    expect((await record()).status).toBe(201);
    expect(
      (await t.db.prepare("SELECT bound_rev FROM status_events WHERE proposal_id = 'B'").first<{ bound_rev: number }>())!.bound_rev,
    ).toBe(2);
  });

  it("records nothing over what was recorded since the list was read, and names it", async () => {
    const held = { set: "birthday-party", to: "2099-01-01", note: "Waiting.", expectedRev: 1 };
    expect((await call("/api/proposal/2/hold-over", held, CHAIR)).status).toBe(201);
    const read = items(1, 2, 3).map((i) => ({ ...i, last: 0 }));
    await writesNothing(() => record({ items: read }), 409, { error: "group-changed", problems: ["B"] });
    await writesNothing(() => record({ items: read.map((i) => ({ ...i, last: -1 })) }), 400, { error: "bad-request" });
    expect((await record()).status).toBe(201); // read again, and taken all the same
  });
  it("records it all the same where one was only tied to another since (SPEC §5, Goes with)", async () => {
    const read = items(1, 2, 3).map((i) => ({ ...i, last: 0 }));
    expect((await call("/api/proposal/2/goes-with", { set: "birthday-party", add: "C", seen: 0 }, CHAIR)).status).toBe(201);
    expect((await record({ items: read })).status).toBe(201);
    const rows = (await events()).filter((e) => e.status_id === "recommended" && e.note === null);
    expect(rows.map((e) => e.group_event_id)).toEqual([null, rows[0]!.id, rows[0]!.id]);
  });
  it.each<[string, string]>([
    [
      "a status set on one",
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_name, created_at) VALUES ('birthday-party', 'C', 'discussing', 'status', 'X', '2026-11-17')",
    ],
    ["a vote opened on an amendment to one", "UPDATE proposals SET lock_state = 'considering' WHERE id = 'C.a1'"],
    ["one withdrawn", "UPDATE proposals SET state = 'withdrawn' WHERE id = 'C'"],
  ])("a race with %s writes for none of them", async (_, sql) => {
    await prop("C.a1", 4, { parent: "C" });
    const db = beforeWrite(() => t.db.prepare(sql).run());
    const res = await record({}, CHAIR, deps({ db }));
    expect([res.status, await json(res)]).toEqual([409, { error: "group-changed", problems: ["C"] }]);
    expect((await events()).filter((e) => e.status_id === "recommended")).toEqual([]);
  });
  it("is refused for a chair removed while it is on its way", async () => {
    const db = beforeWrite(() => t.db.prepare("DELETE FROM member_roles WHERE role = 'chair' AND set_id = 'birthday-party'").run());
    await writesNothing(() => record({}, CHAIR, deps({ db })), 403, { error: "forbidden" });
  });
  it("sent twice, the second writes nothing", async () => {
    expect((await record()).status).toBe(201);
    await writesNothing(() => record(), 409, { error: "group-changed", problems: ["A", "B", "C"] });
  });
  it("stays within the queries a request may make, at the most it takes", async () => {
    for (let n = 4; n <= 40; n++) await prop(`P${n}`, n);
    let queries = 0;
    const db: typeof t.db = {
      prepare: (sql) => {
        const count = (s: ReturnType<typeof t.db.prepare>): typeof s =>
          new Proxy(s, {
            get: (target, key) => {
              if (key === "first" || key === "all" || key === "run") queries++;
              const value = Reflect.get(target, key) as unknown;
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
        return count(t.db.prepare(sql));
      },
      batch: (statements) => (queries++, t.db.batch(statements)),
    } as typeof t.db;
    const res = await record({ items: items(...Array.from({ length: 40 }, (_, i) => i + 1)) }, CHAIR, deps({ db }));
    expect(res.status).toBe(201);
    expect(queries).toBeLessThan(25);
  });
});

describe("taking it back", () => {
  const recorded = async () => {
    await record();
    return (await events())[0]!.id;
  };
  it("reopens every one as recorded in error", async () => {
    const group = await recorded();
    const res = await undo(group);
    expect([res.status, (await json(res))["status"]]).toEqual([201, "discussing"]);
    expect(await states()).toEqual(["A discussing considering", "B discussing considering", "C discussing considering"]);
    expect((await events()).slice(3).map((e) => [e.proposal_id, e.note, e.group_event_id])).toEqual(
      ["A", "B", "C"].map((id) => [id, "Recorded in error", null]),
    );
    await writesNothing(() => undo(group), 409, { error: "group-changed", problems: ["A", "B", "C"] });
  });
  it("takes back none once one no longer stands", async () => {
    const group = await recorded();
    const body = { set: "birthday-party", number: 2, event: "status", reconsidersEventId: group + 1, note: "Again.", reopens: [] };
    expect((await call("/api/status", body, CHAIR)).status).toBe(201);
    await writesNothing(() => undo(group), 409, { error: "group-changed", problems: ["B"] });
  });
  it("names the first event of a group and nothing else, and is the chair's", async () => {
    const group = await recorded();
    await writesNothing(() => undo(group + 1), 400, { error: "unknown-event" });
    await writesNothing(() => undo(999), 400, { error: "unknown-event" });
    await writesNothing(() => undo(group, PAT), 403, { error: "forbidden" });
    await writesNothing(() => undo(group, OTHER), 403, { error: "forbidden" });
  });
});
