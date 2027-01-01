// POST /api/admin/new-term (SPEC §11, §19): an admin closes the cycle in one transaction. Every open proposal is closed with
// its outcome noted, the chosen ones are carried into the new cycle as new proposals, and the set's cycle, convention and rules change.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { dayOf } from "../core/format";
import { sha256Hex as sha } from "../core/hash";
import { openBackupDownload, restoreBackup } from "../core/backupTransfer";
import { packageCycleArchive, type CycleArchive } from "../core/newTerm";
import { packageList } from "../core/report";
import { addSet, addMember, addProposal, addStatusEvent } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { KEY, NOW, afterBatch, json, writeKit } from "./testkit";
import { meteredDb } from "./writeKit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const PAT = "pat@example.org";
const CHAIR = "chair@example.org";
const { call, deps, archive: exportArchive, restore } = writeKit(() => t.db);

const CONVENTION = { name: "Spring Convention", date: "2026-04-15" };
const MINI = `v: 2
id: mini
name: Mini Committee
short: MC
cycle: "2027"
convention: { name: "Spring Convention", date: "2026-04-15" }
documents:
  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], decided: true, in_package: true, roles: [chair] }
  - { id: hold, label: Hold, applies_to: [proposal], carry_forward: true }
  - { id: ratify, label: To ratify, applies_to: [proposal], decided: true, in_package: true, roles: [chair] }
  - { id: declined, label: Declined, applies_to: [proposal], decided: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
`;
const TEXT = "# Mini Bylaws\n\nOne.\nTwo.\nThree.\nFour.\nFive.\n";

const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const all = async <T>(sql: string, ...v: unknown[]) =>
  (
    await t.db
      .prepare(sql)
      .bind(...v)
      .all<T>()
  ).results;
const count = async (sql: string, ...v: unknown[]) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${sql}`, ...v)).n;
const version = async () => (await one<{ v: number }>("SELECT data_version AS v FROM instance_settings")).v;
const config = async () =>
  JSON.parse((await one<{ c: string }>("SELECT config_json AS c FROM sets WHERE id = 'mini'")).c) as Record<string, unknown>;
const snapshotSet = async () => (await assembleSnapshot(t.db, { now: () => NOW })).sets.find((s) => s.id === "mini")!;
/** Everything a refused call must leave as it was. */
const state = async () => ({
  v: await version(),
  proposals: await all("SELECT * FROM proposals ORDER BY number"),
  events: await count("status_events"),
  config: await config(),
});

/**
 * A recommended and placed if time permits, B under discussion, C held (carries forward), A.a1 an amendment of A.
 * A, B and C each change a different line of the text, no two adjacent.
 */
beforeEach(async () => {
  await t.reset();
  for (const [email, name, admin] of [
    [ROOT, "Ruth Root", true],
    [PAT, "Pat Member", false],
    [CHAIR, "Chris Chair", false],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, admin });
  expect((await call("/api/admin/import-set", { config: MINI, files: { "bylaws.md": TEXT } }, ROOT)).status).toBe(201);
  await t.db
    .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'mini', 'chair')")
    .bind(await fingerprint(CHAIR, KEY))
    .run();
  await addProposal(t.db, {
    set: "mini",
    id: "A",
    number: 1,
    changes: { bylaws: TEXT.replace("One.", "Uno.") },
    status: "recommended",
    lock: "decided",
    reportNumber: "1",
    author: "Pat Member",
  });
  await addStatusEvent(t.db, { set: "mini", proposal: "A", status: "recommended", boundRev: 1, tally: { yes: 5, no: 1, abstain: 0 } });
  const decision = (await one<{ id: number }>("SELECT id FROM status_events WHERE proposal_id = 'A'")).id;
  await addStatusEvent(t.db, {
    set: "mini",
    proposal: "A",
    status: "recommended",
    kind: "placement",
    boundRev: 1,
    target: decision,
    placement: "reserve",
    carried: true,
    question: "If time permits?",
    tally: { yes: 4, no: 2, abstain: 0 },
  });
  await addProposal(t.db, { set: "mini", id: "B", number: 2, changes: { bylaws: TEXT.replace("Three.", "Tres.") }, status: "discussing" });
  await addProposal(t.db, {
    set: "mini",
    id: "C",
    number: 3,
    changes: { bylaws: TEXT.replace("Five.", "Cinco.") },
    status: "hold",
    title: "Spanish five",
    sections: [{ heading: "Rationale", text: "Because." }],
    author: "Pat Member",
  });
  await addStatusEvent(t.db, { set: "mini", proposal: "C", status: "hold" });
  await t.db
    .prepare("UPDATE proposals SET proposer_fingerprint = ? WHERE id IN ('A', 'C')")
    .bind(await fingerprint(PAT, KEY))
    .run();
  await addProposal(t.db, {
    set: "mini",
    id: "A.a1",
    number: 4,
    parent: "A",
    changes: { bylaws: TEXT.replace("One.", "Une.") },
    status: "pending",
  });
});

const ROWS = [
  { number: 1, outcome: "close", note: "Not reached" },
  { number: 2, outcome: "close" },
  { number: 3, outcome: "carry" },
  { number: 4, outcome: "close" },
];
const body = async (over: Record<string, unknown> = {}) => ({
  set: "mini",
  expectedDataVersion: await version(),
  expected: { cycle: "2027", convention: CONVENTION },
  cycle: "2029",
  rows: ROWS,
  ...over,
});
const close = (b: Record<string, unknown>, as = ROOT, d = deps()) => call("/api/admin/new-term", b, as, d);

describe("new-term: who may close a cycle, and races", () => {
  it.each([
    ["a member", PAT],
    ["a chair", CHAIR],
  ])("refuses %s who is not an admin, and changes nothing", async (_, as) => {
    const before = await state();
    expect((await close(await body(), as)).status).toBe(403);
    expect(await state()).toEqual(before);
  });

  it("an admin demoted after the checks is refused (403) and nothing is written", async () => {
    const before = await state();
    const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE members SET admin = 0 WHERE name = 'Ruth Root'").run());
    expect((await close(await body(), ROOT, deps({ db: raced }))).status).toBe(403);
    expect(await state()).toEqual(before);
  });

  it("refuses a stale expectedDataVersion (409) and changes nothing", async () => {
    const before = await state();
    const res = await close(await body({ expectedDataVersion: (await version()) - 1 }));
    expect([res.status, (await json(res))["error"]]).toEqual([409, "conflict"]);
    expect(await state()).toEqual(before);
  });

  it("a member writing after the checks (a comment) makes it a conflict (409), and nothing of the close is written", async () => {
    const b = await body();
    const raced = afterBatch(t.db, 2, () =>
      t.db.batch([
        t.db
          .prepare(
            "INSERT INTO comments (set_id, proposal_id, author_name, body, created_at) VALUES ('mini', 'B', 'Pat Member', 'Late word', ?)",
          )
          .bind(NOW),
        t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1"),
      ]),
    );
    const before = await state();
    const res = await close(b, ROOT, deps({ db: raced }));
    expect(res.status).toBe(409);
    const after = await state();
    expect(after.proposals).toEqual(before.proposals);
    expect(after.events).toBe(before.events);
    expect(after.config).toEqual(before.config);
  });

  it("a second identical call after success is refused (409) and carries nothing twice", async () => {
    const b = await body();
    expect((await close(b)).status).toBe(201);
    const after = await state();
    const again = await close(b);
    expect(again.status).toBe(409);
    expect(await state()).toEqual(after);
    expect(await count("proposals")).toBe(5);
  });

  it("says so when more proposals are open than one close can take", async () => {
    const rows = Array.from({ length: 2001 }, (_, n) => ({ number: n + 1, outcome: "close" }));
    const res = await close(await body({ rows }));
    expect([res.status, await json(res)]).toEqual([409, { error: "too-many-open" }]);
  });

  it("refuses rows that do not list exactly the open proposals (409 rows-changed)", async () => {
    const before = await state();
    for (const rows of [
      ROWS.slice(0, 3),
      [...ROWS, { number: 9, outcome: "close" }],
      [...ROWS.slice(0, 3), { number: 9, outcome: "close" }],
    ]) {
      const res = await close(await body({ rows }));
      expect([res.status, (await json(res))["error"]]).toEqual([409, "rows-changed"]);
    }
    expect(await state()).toEqual(before);
  });

  it("refuses carrying an amendment, and a ratify status that is not a decided package status for proposals (400)", async () => {
    const before = await state();
    const amend = ROWS.map((r) => (r.number === 4 ? { number: 4, outcome: "carry" } : r));
    expect((await close(await body({ rows: amend }))).status).toBe(400);
    for (const ratifyStatus of ["hold", "declined", "pending", "nope"]) {
      const rows = ROWS.map((r) => (r.number === 3 ? { number: 3, outcome: "carry", ratifyStatus } : r));
      expect((await close(await body({ rows }))).status, ratifyStatus).toBe(400);
    }
    const onClose = ROWS.map((r) => (r.number === 2 ? { number: 2, outcome: "close", ratifyStatus: "ratify" } : r));
    expect((await close(await body({ rows: onClose }))).status).toBe(400);
    expect(await state()).toEqual(before);
  });

  it("refuses carrying a minority report that asks for no change (409), closes it, and restores it whole", async () => {
    await addProposal(t.db, {
      set: "mini",
      id: "D",
      number: 5,
      changes: {},
      status: "discussing",
      author: "Pat Member",
      minorityReport: { for: "A", declaredBy: "Pat Member", signers: [{ name: "Pat Member" }] },
    });
    const before = await state();
    const res = await close(await body({ rows: [...ROWS, { number: 5, outcome: "carry" }] }));
    expect([res.status, (await json(res))["error"]]).toEqual([409, "no-change-report"]);
    expect(await state()).toEqual(before);
    expect((await close(await body({ rows: [...ROWS, { number: 5, outcome: "close" }] }))).status).toBe(201);
    const revision = await one("SELECT * FROM proposal_revisions WHERE proposal_id = 'D'");
    const back = await restore(await exportArchive(ROOT), ROOT);
    expect(back.status, await back.clone().text()).toBe(201);
    expect(await one("SELECT * FROM proposal_revisions WHERE proposal_id = 'D'")).toEqual(revision);
    expect(await count("minority_reports")).toBe(1);
  });

  it("refuses a new cycle whose slug a proposal of the set already uses, or the current one (409 cycle-used)", async () => {
    await addProposal(t.db, {
      set: "mini",
      id: "E",
      number: 7,
      changes: { bylaws: TEXT.replace("Two.", "Zwei.") },
      status: "discussing",
      state: "withdrawn",
    });
    await t.db.prepare("UPDATE proposals SET cycle = 'Term A' WHERE id = 'E'").run();
    const before = await state();
    for (const cycle of ["2027", "term a", "TERM-A"]) {
      const res = await close(await body({ cycle }));
      expect([res.status, (await json(res))["error"]], cycle).toEqual([409, "cycle-used"]);
    }
    expect(await state()).toEqual(before);
  });

  it("refuses a committee rule without its basis through the shared validator (400 invalid-config)", async () => {
    const before = await state();
    const res = await close(await body({ committee_rules: { quorum: { label: "A majority" } } }));
    expect([res.status, (await json(res))["error"]]).toEqual([400, "invalid-config"]);
    expect(
      ((await json(await close(await body({ committee_rules: { quorum: { label: "A majority" } } }))))["problems"] as string[]).join("\n"),
    ).toMatch(/basis is required/);
    expect(await state()).toEqual(before);
  });

  it("refuses a stale `expected` (409 conflict)", async () => {
    const res = await close(await body({ expected: { cycle: "2027" } }));
    expect([res.status, (await json(res))["error"]]).toEqual([409, "conflict"]);
  });

  it("refuses a malformed body (400)", async () => {
    for (const over of [
      { rows: [...ROWS, ROWS[0]] },
      { rows: "x" },
      { rows: [{ number: 1, outcome: "keep" }] },
      { rows: [{ number: 1, outcome: "close", note: "x".repeat(501) }] },
      { rows: [{ number: 1, outcome: "close", extra: 1 }] },
      { expectedDataVersion: "1" },
      { cycle: 7 },
      { set: "Nope!" },
    ]) {
      expect((await close(await body(over))).status, JSON.stringify(over).slice(0, 60)).toBe(400);
    }
    expect((await close(await body({ set: "nope" }))).status).toBe(404);
  });
});

const recordClear = () =>
  t.db.prepare("UPDATE sets SET new_term_json = json_set(new_term_json, '$.cleared', json('true')) WHERE id = 'mini'").run();

describe("new-term: the admin's calendar day", () => {
  const dates = async () =>
    (await all<{ d: string }>("SELECT DISTINCT recorded_date AS d FROM status_events WHERE event_kind = 'cycle-closed'")).map((r) => r.d);

  it("dates the close with the day the browser sends", async () => {
    expect((await close(await body({ date: "2026-11-16" }))).status).toBe(201);
    expect(await dates()).toEqual(["2026-11-16"]);
  });

  it("uses the Worker's day when none is sent", async () => {
    expect((await close(await body())).status).toBe(201);
    expect(await dates()).toEqual(["2026-11-17"]);
  });

  it("takes the day ahead of the Worker's, where the admin is east of it", async () => {
    expect((await close(await body({ date: "2026-11-18" }))).status).toBe(201);
    expect(await dates()).toEqual(["2026-11-18"]);
  });

  it.each(["2026-11-15", "2000-01-01", "2026-11-19", "17 Nov 2026"])("refuses %s (400) and writes nothing", async (date) => {
    const before = await state();
    const res = await close(await body({ date }));
    expect([res.status, (await json(res))["error"]]).toEqual([400, "bad-date"]);
    expect(await state()).toEqual(before);
  });
});

describe("new-term: the closing report and what a carried proposal brings", () => {
  const archived = async () =>
    JSON.parse((await one<{ c: string }>("SELECT new_term_json AS c FROM sets WHERE new_term_json IS NOT NULL")).c) as CycleArchive;
  const recommended = (report: string) => report.split("\n## Recommended proposals\n")[1]!.split(/\n## /)[0]!;

  it("prints a recommendation the adopted text now holds in the wording decided, with its outcome", async () => {
    const published = TEXT.replace("One.", "Uno.");
    const imported = { set: "mini", doc: "bylaws", expectedSha: await sha(TEXT), text: published };
    expect((await call("/api/admin/import-document", imported, ROOT)).status).toBe(201);
    const rows = ROWS.map((r) => (r.number === 1 ? { ...r, note: "Adopted as recommended" } : r));
    expect((await close(await body({ rows }))).status).toBe(201);
    const { report, rows: kept } = await archived();
    const part = recommended(report);
    expect(part).toMatch(/### #A — .* \(if time permits\) — Adopted as recommended\n/);
    expect(part).toContain("5 yes, 1 no, 0 abstain");
    expect(part).toMatch(/Current text:\n\n {4}One\.[\s\S]*Proposed text:\n\n {4}Uno\./);
    expect(part).not.toContain("On an earlier text");
    expect(report).toContain("Outcomes are as recorded at the close.");
    expect(report.split("## Other proposals and amendments")[1]).not.toContain("#A —");
    expect(kept.find((r) => r.id === "A")).toMatchObject({ group: "reserve", behind: "empty" });
  });

  it("says a recommendation closed without an outcome has none, and where a carried one went", async () => {
    const rows = ROWS.map((r) => (r.number === 1 ? { number: 1, outcome: "close" } : r));
    expect((await close(await body({ rows }))).status).toBe(201);
    expect(recommended((await archived()).report)).toContain("(if time permits) — No outcome recorded\n");
    await t.db.prepare("UPDATE sets SET new_term_json = NULL WHERE id = 'mini'").run();
    await t.db.prepare("UPDATE proposals SET state = 'open' WHERE id = 'A'").run();
    const again = [
      { number: 1, outcome: "carry", note: "Not reached" },
      { number: 5, outcome: "close" },
    ];
    const res = await close(await body({ expected: { cycle: "2029", convention: CONVENTION }, cycle: "2031", rows: again }));
    expect(res.status, await res.clone().text()).toBe(201);
    expect(recommended((await archived()).report)).toContain("— Not reached; carried forward as #E\n");
  });

  it("carries the reason a proposal was last held over, and the archive restores whole", async () => {
    const to = "2026-12-24";
    const hold = (note: string) => call("/api/proposal/3/hold-over", { set: "mini", to, note, date: NOW.slice(0, 10) }, CHAIR);
    expect((await hold("Too long")).status).toBe(201);
    expect((await hold("Clashes with #B.")).status).toBe(201);
    const rows = ROWS.map((r) => (r.number === 3 ? { ...r, note: "Put off" } : r));
    expect((await close(await body({ rows }))).status).toBe(201);
    const origin = "Carried forward from #3 (C), 2027: Put off. Held over with the reason “Clashes with #B.”";
    expect((await snapshotSet()).proposals.find((p) => p.id === "D")?.origin).toBe(origin);
    const back = await restore(await exportArchive(ROOT), ROOT);
    expect(back.status, await back.clone().text()).toBe(201);
    expect((await snapshotSet()).proposals.find((p) => p.id === "D")?.origin).toBe(origin);
  });

  it("restores an outcome put right after the close", async () => {
    expect((await close(await body())).status).toBe(201);
    const { id } = await one<{ id: number }>("SELECT id FROM status_events WHERE proposal_id = 'B' AND event_kind = 'cycle-closed'");
    expect((await call("/api/admin/outcome", { set: "mini", number: 2, event: id, note: "Failed" }, ROOT)).status).toBe(201);
    const events = await all("SELECT * FROM status_events ORDER BY id");
    const back = await restore(await exportArchive(ROOT), ROOT);
    expect(back.status, await back.clone().text()).toBe(201);
    expect(await all("SELECT * FROM status_events ORDER BY id")).toEqual(events);
  });

  it("holds every recommendation of a year people worked in, comments included (fixtures/larkspur-closed-2028.sql)", async () => {
    await t.reset();
    const sql = readFileSync(fileURLToPath(new URL("../../fixtures/larkspur-closed-2028.sql", import.meta.url)), "utf-8").split("\n");
    await t.db.batch(sql.filter((line) => line && !line.startsWith("--")).map((line) => t.db.prepare(line)));
    await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
    const { id: set, c } = await one<{ id: string; c: string }>("SELECT id, new_term_json AS c FROM sets WHERE new_term_json IS NOT NULL");
    const first = JSON.parse(c) as CycleArchive;
    // The year as it stood after the import and before its close.
    const closed = JSON.stringify(first.rows.map((r) => r.number));
    await t.db.batch([
      t.db.prepare("UPDATE proposals SET state = 'open' WHERE number IN (SELECT value FROM json_each(?))").bind(closed),
      t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE set_id = ? AND state = 'open' AND number > ?").bind(set, first.cutoff),
      t.db
        .prepare("UPDATE sets SET new_term_json = NULL, config_json = json_set(config_json, '$.cycle', ?) WHERE id = ?")
        .bind(first.previous, set),
    ]);
    const config = JSON.parse((await one<{ c: string }>("SELECT config_json AS c FROM sets WHERE id = ?", set)).c) as Record<
      string,
      unknown
    >;
    const expected = Object.fromEntries(
      ["cycle", "convention", "committee_rules"].flatMap((k) => (config[k] === undefined ? [] : [[k, config[k]]])),
    );
    const rows = first.rows.map((r) => ({ number: r.number, outcome: "close", note: "Adopted as recommended" }));
    const res = await close({ set, expectedDataVersion: await version(), expected, cycle: "2099", rows });
    expect(res.status, await res.clone().text()).toBe(201);
    const { report, rows: kept } = await archived();
    const ids = kept.filter((r) => r.group === "recommended" || r.group === "reserve").map((r) => r.id);
    expect(ids.length).toBeGreaterThan(10);
    const part = recommended(report);
    for (const id of ids) expect(part, id).toContain(`\n### #${id} — `);
    expect(part).not.toMatch(/Exact wording|No change against the current text/);
    expect(report).not.toContain("Comments are left out");
  });
});

describe("new-term: what a close records", () => {
  it.each([
    { order: "number", turn: false, b: "D", c: "E" },
    { order: "the reverse", turn: true, b: "E", c: "D" },
  ])("renumbers carried Depends on lines to the copies, with rows sent in $order order", async ({ turn, b, c }) => {
    const line = (id: string, text: string) =>
      t.db.prepare("UPDATE proposal_revisions SET condition_text = ? WHERE proposal_id = ?").bind(text, id).run();
    // B names C, which is carried after it; C names B, and A, which is not carried.
    await line("B", "Only if #C passes");
    await line("C", "Only if #B passes, and #A.a1 does not; see #A.");
    const rows = ROWS.map((r) => (r.number === 2 ? { number: 2, outcome: "carry" } : r));
    expect((await close(await body({ rows: turn ? [...rows].reverse() : rows }))).status).toBe(201);
    const copy = async (id: string) =>
      (await one<{ line: string }>("SELECT condition_text AS line FROM proposal_revisions WHERE proposal_id = ?", id)).line;
    expect(await copy(b)).toBe(`Only if #${c} passes`);
    expect(await copy(c)).toBe(`Only if #${b} passes, and #A.a1 does not; see #A.`);
  });

  it("dates the closing report's held-over list by the admin's day, not the Worker's", async () => {
    const yesterday = new Date(Date.parse(NOW) - 86_400_000).toISOString().slice(0, 10);
    // A hold ends on its day: by the admin's yesterday it still runs, by the Worker's today it is over.
    const to = NOW.slice(0, 10);
    const held = await call("/api/proposal/2/hold-over", { set: "mini", to, note: "Later", date: yesterday }, CHAIR);
    expect(held.status).toBe(201);
    expect((await close(await body({ date: yesterday }))).status).toBe(201);
    const receipt = (await one<{ receipt: string }>("SELECT new_term_json AS receipt FROM sets WHERE id = 'mini'")).receipt;
    expect(JSON.parse(receipt).report).toContain("## Held over");
  });

  it("dates what the closing report says of a comment by the instance's day, and leaves no zone behind", async () => {
    await t.db.prepare("UPDATE instance_settings SET organization_json = ?").bind('{"timeZone":"Pacific/Kiritimati"}').run();
    await t.db
      .prepare(
        "INSERT INTO comments (set_id, proposal_id, author_name, body, created_at) VALUES ('mini', 'B', 'Ann', 'Late.', '2026-12-09T20:00:00Z')",
      )
      .run();
    expect((await close(await body())).status).toBe(201);
    const receipt = (await one<{ receipt: string }>("SELECT new_term_json AS receipt FROM sets WHERE id = 'mini'")).receipt;
    expect(JSON.parse(receipt).report).toContain("Comment by Ann — 10 Dec 2026");
    expect(dayOf("2026-12-09T12:00:00Z")).toBe("2026-12-09");
  });

  it("records a close with no open proposals and keeps its withdrawn rows out of the next archive", async () => {
    await t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE set_id = 'mini'").run();
    const first = await close(await body({ rows: [] }));
    expect(first.status).toBe(201);
    const archive = async () =>
      JSON.parse((await one<{ receipt: string }>("SELECT new_term_json AS receipt FROM sets WHERE id = 'mini'")).receipt);
    expect(await archive()).toMatchObject({ cycle: "2029", closed: 0, included: [1, 2, 3, 4], cutoff: 4, cleared: false });
    const original = await archive();
    expect(original.report).toMatch(/^# Closing report — /);
    await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.cycle', 'Renamed') WHERE id = 'mini'").run();
    const next = await body({ expected: { cycle: "Renamed", convention: CONVENTION }, cycle: "2031", rows: [] });
    const blocked = await close(next);
    expect([blocked.status, await json(blocked)]).toEqual([409, { error: "term-incomplete" }]);
    expect(await archive()).toEqual(original);
    await recordClear();
    const second = await close(next);
    expect(second.status).toBe(201);
    expect(await archive()).toMatchObject({ cycle: "2031", closed: 0, included: [], cutoff: 4, cleared: false });
  });

  it("acceptance 11: after the published text is imported, adopted, conflicting and untouched proposals show as such; closed ones keep their record and the carried one is new and behind", async () => {
    // A was adopted as written; B's line was changed another way on the floor; C's line is untouched.
    const published = TEXT.replace("One.", "Uno.").replace("Three.", "Drei.");
    expect(
      (await call("/api/admin/import-document", { set: "mini", doc: "bylaws", expectedSha: await sha(TEXT), text: published }, ROOT))
        .status,
    ).toBe(201);
    const preview = new Map((await snapshotSet()).proposals.map((p) => [p.id, p.behind?.result]));
    expect([preview.get("A"), preview.get("B"), preview.get("C")]).toEqual(["empty", "conflict", "rebased"]);
    const eventsOfA = await all("SELECT * FROM status_events WHERE proposal_id = 'A' ORDER BY id");

    const rows = [
      { number: 1, outcome: "close", note: "Adopted at convention" },
      { number: 2, outcome: "close" },
      { number: 3, outcome: "carry", note: "Not reached" },
      { number: 4, outcome: "close" },
    ];
    const res = await close(await body({ rows }));
    expect(res.status).toBe(201);
    const out = await json(res);
    expect(out).toMatchObject({
      set: "mini",
      cycle: "2029",
      carried: [{ from: 3, number: 5, id: "D" }],
      closed: 4,
      dataVersion: await version(),
    });

    const set = await snapshotSet();
    const by = new Map(set.proposals.map((p) => [p.id, p]));
    for (const id of ["A", "B", "C", "A.a1"]) expect(by.get(id)?.state, id).toBe("closed");
    expect(by.get("A")?.stateHistory.at(-1)).toMatchObject({
      event: "cycle-closed",
      by: "Ruth Root",
      date: NOW.slice(0, 10),
      note: "Adopted at convention",
    });
    expect(by.get("C")?.stateHistory.at(-1)?.note).toBe("Not reached; carried forward as #5");
    expect(by.get("B")?.stateHistory.at(-1)?.note).toBeUndefined();
    // The closed proposals' decisions and placement stay exactly as recorded.
    expect(await all("SELECT * FROM status_events WHERE proposal_id = 'A' AND event_kind <> 'cycle-closed' ORDER BY id")).toEqual(
      eventsOfA,
    );
    expect(by.get("A")?.status).toBe("recommended");

    const d = by.get("D")!;
    expect(d).toMatchObject({
      number: 5,
      cycle: "2029",
      state: "open",
      status: "discussing",
      author: "Pat Member",
      title: "Spanish five",
      body: [{ heading: "Rationale", text: "Because." }],
      origin: "Carried forward from #3 (C), 2027: Not reached",
      behind: { result: "rebased" },
      locked: false,
      revision: 1,
    });
    expect(d.reportNumber).toBeUndefined();
    expect(d.passedFirst).toBeUndefined();
    const rev = await one<Record<string, unknown>>("SELECT * FROM proposal_revisions WHERE proposal_id = 'D'");
    const old = await one<Record<string, unknown>>("SELECT * FROM proposal_revisions WHERE proposal_id = 'C'");
    expect(rev).toMatchObject({ rev: 1, reason: "seed", editor_name: "Ruth Root", changes_json: old["changes_json"], report_number: null });
    expect(await one("SELECT proposer_fingerprint AS f FROM proposals WHERE id = 'D'")).toEqual({ f: await fingerprint(PAT, KEY) });
    expect(await config()).toMatchObject({ cycle: "2029", convention: CONVENTION });
  });

  it("acceptance 14: a passed-first item carried to ratify is decided, in the package, and records the first passage", async () => {
    const rows = ROWS.map((r) => (r.number === 1 ? { number: 1, outcome: "carry", ratifyStatus: "ratify" } : r));
    expect((await close(await body({ rows, convention: { name: "Fall Convention", date: "2029-09-01" } }))).status).toBe(201);
    const set = await snapshotSet();
    const d = set.proposals.find((p) => p.id === "D")!;
    expect(d).toMatchObject({
      status: "ratify",
      locked: true,
      passedFirst: "2027",
      cycle: "2029",
      origin: "Carried forward from #1 (A), 2027, report 1, passed-first 2027",
    });
    expect(d.statusHistory).toEqual([
      expect.objectContaining({
        status: "ratify",
        by: "Ruth Root",
        date: "2026-04-15",
        note: "Passed first at Spring Convention",
        boundRev: 1,
      }),
    ]);
    expect(packageList(set).map((p) => p.id)).toEqual(["D"]);
  });

  it("not reached: a whole recommended report closed keeps every decision and placement and leaves the new package empty; a cycle label like 2024-26 is accepted", async () => {
    const before = await all("SELECT * FROM status_events ORDER BY id");
    const rows = ROWS.map((r) => ({ number: r.number, outcome: "close", note: "Not reached" }));
    expect((await close(await body({ rows, cycle: "2024-26", convention: null }))).status).toBe(201);
    const after = await all<Record<string, unknown>>("SELECT * FROM status_events ORDER BY id");
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length).map((e) => [e["proposal_id"], e["event_kind"], e["note"]])).toEqual([
      ["A", "cycle-closed", "Not reached"],
      ["B", "cycle-closed", "Not reached"],
      ["C", "cycle-closed", "Not reached"],
      ["A.a1", "cycle-closed", "Not reached"],
    ]);
    const set = await snapshotSet();
    expect(packageList(set)).toEqual([]);
    expect(set.config.cycle).toBe("2024-26");
    expect(set.config).not.toHaveProperty("convention");
  });

  it("clears the report order and the set's machine reviews, and keeps other sets' reviews", async () => {
    await addSet(t.db, "other", { statuses: [] });
    await t.db.prepare("INSERT INTO rankings SELECT id, lower(hex(zeroblob(32))), '[]','[]','now' FROM sets").run();
    const cfg = await config();
    await t.db
      .prepare("UPDATE sets SET config_json = ? WHERE id = 'mini'")
      .bind(JSON.stringify({ ...cfg, report_order: ["A", "C"], agenda_order: ["C", "A"] }))
      .run();
    await t.db
      .prepare(
        "INSERT INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES ('mini', 1, 'done', 'r', 'm', '[]', 'ok', ?, ?, ?)",
      )
      .bind(NOW, NOW, NOW)
      .run();
    await t.db.prepare("INSERT INTO meeting_now SELECT set_id, min(id), 'now' FROM proposals GROUP BY set_id").run();
    expect((await close(await body())).status).toBe(201);
    expect(await count("meeting_now WHERE set_id = 'mini'")).toBe(0);
    expect(await config()).not.toHaveProperty("report_order");
    expect(await config()).not.toHaveProperty("agenda_order");
    expect(await count("rankings WHERE set_id = 'other'")).toBe(1);
    expect(await count("rankings WHERE set_id = 'mini'")).toBe(0);
    expect(await count("reviews WHERE set_id = 'mini'")).toBe(0);
  });

  it("gives each carried proposal the next number and working letter, never one used before in the set", async () => {
    await addProposal(t.db, {
      set: "mini",
      id: "E",
      number: 7,
      changes: { bylaws: TEXT.replace("Two.", "Zwei.") },
      status: "discussing",
      state: "withdrawn",
    });
    const rows = [
      { number: 1, outcome: "carry" },
      { number: 2, outcome: "carry" },
      { number: 3, outcome: "close" },
      { number: 4, outcome: "close" },
    ];
    const res = await close(await body({ rows }));
    expect((await json(res))["carried"]).toEqual([
      { from: 1, number: 8, id: "F" },
      { from: 2, number: 9, id: "G" },
    ]);
  });

  it("an exported archive of the closed cycle restores whole", async () => {
    const rows = ROWS.map((r) => (r.number === 1 ? { number: 1, outcome: "carry", ratifyStatus: "ratify" } : r));
    expect((await close(await body({ rows }))).status).toBe(201);
    const archive = await exportArchive(ROOT);
    const before = {
      proposals: await all("SELECT * FROM proposals ORDER BY number"),
      revisions: await all("SELECT * FROM proposal_revisions ORDER BY proposal_id, rev"),
      events: await all("SELECT * FROM status_events ORDER BY id"),
    };
    const res = await restore(archive, ROOT);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await count("proposals WHERE state = 'cycle-closed'")).toBe(4);
    expect(await one("SELECT status_id, lock_state, passed_first FROM proposals WHERE id = 'D'")).toEqual({
      status_id: "ratify",
      lock_state: "decided",
      passed_first: "2027",
    });
    const strip = (rows: Array<Record<string, unknown>>) => rows.map(({ updated_at: _u, ...r }) => r);
    expect(strip(await all("SELECT * FROM proposals ORDER BY number"))).toEqual(strip(before.proposals as Array<Record<string, unknown>>));
    expect(await all("SELECT * FROM proposal_revisions ORDER BY proposal_id, rev")).toEqual(before.revisions);
    expect(await all("SELECT * FROM status_events ORDER BY id")).toEqual(before.events);
  });

  it("restore refuses passed_first on an amendment or with a line break, naming the row", async () => {
    const rows = ROWS.map((r) => (r.number === 1 ? { number: 1, outcome: "carry", ratifyStatus: "ratify" } : r));
    expect((await close(await body({ rows }))).status).toBe(201);
    const archive = (await exportArchive(ROOT)) as { proposals: Array<Record<string, unknown>> };
    // The amendment's own row is named; a line break in a carried row is found through the receipt's carried list.
    for (const [id, value, problem] of [
      ["A.a1", "2027", "proposals[4] has an invalid passed_first"],
      ["D", "2027\n2029", "sets[1] has an invalid carried proposal"],
    ] as const) {
      const bad = structuredClone(archive);
      bad.proposals.find((p) => p["id"] === id)!["passed_first"] = value;
      const res = await restore(bad, ROOT);
      expect(res.status, id).toBe(400);
      expect((await json(res))["problems"], id).toEqual([problem]);
    }
  });

  it("restore rejects invalid receipt references before changing the live record", async () => {
    expect((await close(await body())).status).toBe(201);
    const backup = (await exportArchive(ROOT)) as { sets: Array<{ new_term_json: string }> };
    const row = backup.sets[0]!;
    const receipt = JSON.parse(row.new_term_json) as CycleArchive;
    const before = await state();
    const duplicate = "sets[1] has duplicate proposal references in its new-term receipt";
    const damages: Array<[(r: CycleArchive) => void, string[]]> = [
      [
        (r) => {
          r.included.push(r.included[0]!);
        },
        [duplicate],
      ],
      [
        (r) => {
          r.included.push(50_000);
        },
        ["sets[1] has an invalid included proposal"],
      ],
      [
        (r) => {
          r.rows[0] = r.rows[1]!;
        },
        [duplicate],
      ],
      [
        (r) => {
          r.rows[0] = { ...r.rows[0]!, id: "D", number: 5 };
          r.included.push(5);
          r.cutoff = 5;
        },
        ["sets[1] has an invalid closed proposal", "sets[1] has an invalid carried proposal"],
      ],
      [
        (r) => {
          r.carried.push(r.carried[0]!);
        },
        [duplicate],
      ],
      [
        (r) => {
          r.carried.pop();
        },
        ["sets[1] has an invalid carried proposal"],
      ],
      [
        (r) => {
          r.carried[0]!.number = 50_000;
        },
        ["sets[1] has an invalid carried proposal"],
      ],
    ];
    for (const [damage, problems] of damages) {
      const changed = structuredClone(receipt);
      damage(changed);
      row.new_term_json = JSON.stringify(changed);
      const response = await restore(backup, ROOT);
      expect(response.status).toBe(400);
      expect(await json(response)).toMatchObject({ error: "invalid-archive", problems });
      expect(await state()).toEqual(before);
    }
  }, 60_000); // seven staged restores; over 5 s when the whole suite runs in parallel

  it("leaves comments out of the frozen report rather than refuse a close they make too large", async () => {
    await t.db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 110)
      INSERT INTO comments (set_id, proposal_id, author_name, body, created_at)
      SELECT 'mini', 'A', 'Pat Member', ?, ? FROM n`,
      )
      .bind("é".repeat(10_000), NOW)
      .run();
    expect((await close(await body())).status).toBe(201);
    const { c } = await one<{ c: string }>("SELECT new_term_json AS c FROM sets WHERE id = 'mini'");
    const { report } = JSON.parse(c) as CycleArchive;
    expect(report).toContain("Comments are left out of this report");
    expect(report).not.toContain("é");
    expect(await count("comments")).toBe(110);
  });

  it("preserves the live cycle when its report would exceed a D1 row even without comments", async () => {
    await t.db
      .prepare("UPDATE proposal_revisions SET sections_json = ? WHERE proposal_id = 'A'")
      .bind(JSON.stringify([{ heading: "Rationale", text: "x\n".repeat(300_000) }]))
      .run();
    const before = await state();
    const response = await close(await body());
    expect([response.status, await json(response)]).toEqual([409, { error: "cycle-report-too-large" }]);
    expect(await state()).toEqual(before);
    expect(await one("SELECT new_term_json FROM sets WHERE id = 'mini'")).toEqual({ new_term_json: null });
  });

  it("closes a cycle despite historical comments beyond the legacy backup cap", async () => {
    await t.db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501)
      INSERT INTO comments (set_id, proposal_id, author_name, body, created_at)
      SELECT 'mini', 'B', 'Pat Member', ?, ? FROM n`,
      )
      .bind("é".repeat(10_000), NOW)
      .run();
    const closed = await close(await body());
    expect(closed.status).toBe(201);
    const receipt = (await json(closed)).receipt as { id: string };
    const fetchImpl: typeof fetch = (input, init) => call(String(input), JSON.parse(String(init?.body)), ROOT);
    const signal = new AbortController().signal;
    const download = await openBackupDownload(signal, fetchImpl);
    const zip = await packageCycleArchive(download, "mini", [], receipt.id, signal);
    const header = new DataView(await zip.slice(0, 30).arrayBuffer());
    const backupBytes = header.getUint32(18, true);
    expect(backupBytes).toBeGreaterThan(10_000_000);
    const start = 30 + header.getUint16(26, true);
    expect(await zip.slice(30, start).text()).toBe("backup.json");
    const backup = new File([zip.slice(start, start + backupBytes)], "backup.json");
    expect(await restoreBackup(backup, false, signal, fetchImpl)).toMatchObject({ ok: true });
    expect(await count("comments")).toBeGreaterThanOrEqual(501);
  }, 120_000);

  it("transfers a closed cycle with every step inside Workers Free's 50 D1 queries", async () => {
    const extra = Array.from({ length: 30 }, (_, i) => ({ id: "X" + i, number: 10 + i }));
    for (const { id, number } of extra) {
      await addProposal(t.db, { set: "mini", id, number, changes: { bylaws: TEXT.replace("Four.", "Four " + id) }, status: "hold" });
      await addStatusEvent(t.db, { set: "mini", proposal: id, status: "hold" });
    }
    await t.db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 600)
      INSERT INTO comments (set_id, proposal_id, author_name, body, created_at) SELECT 'mini', 'B', 'Pat Member', 'Why?', ? FROM n`,
      )
      .bind(NOW)
      .run();
    const closed = await close(
      await body({ rows: [...ROWS, ...extra.map(({ number }, i) => ({ number, outcome: i % 2 ? "carry" : "close" }))] }),
    );
    expect(closed.status).toBe(201);
    const receipt = (await json(closed)).receipt as { id: string };
    let most = 0;
    let requests = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      let queries = 0;
      const counted = meteredDb(t.db, (n) => {
        queries += n;
      });
      const response = await call(String(input), JSON.parse(String(init?.body)), ROOT, deps({ db: counted }));
      most = Math.max(most, queries);
      requests++;
      return response;
    };
    const signal = new AbortController().signal;
    const zip = await packageCycleArchive(await openBackupDownload(signal, fetchImpl), "mini", [], receipt.id, signal);
    const start = 30 + new DataView(await zip.slice(0, 30).arrayBuffer()).getUint16(26, true);
    const size = new DataView(await zip.slice(0, 30).arrayBuffer()).getUint32(18, true);
    expect(await restoreBackup(new File([zip.slice(start, start + size)], "backup.json"), false, signal, fetchImpl)).toMatchObject({
      ok: true,
    });
    expect(most).toBeLessThanOrEqual(45);
    // Few D1 calls per step keep it near the CPU allowance; the whole transfer stays a few hundred requests at most.
    expect(requests).toBeLessThan(250);
  }, 120_000);

  it("preserves large escaped historical values during rollover", async () => {
    // Every character doubles in JSON; an earlier adopted text is the largest value the routes can store.
    const text = '"\\'.repeat(490_000);
    await t.db
      .prepare("INSERT INTO base_texts (set_id, doc_id, sha, text) VALUES ('mini', 'bylaws', ?, ?)")
      .bind(await sha(text), text)
      .run();
    expect((await close(await body())).status).toBe(201);
    expect(await exportArchive(ROOT)).toHaveProperty("proposals");
  });

  it("carrying a passed-first item again keeps the cycle and record of its first passage", async () => {
    const first = ROWS.map((r) => (r.number === 1 ? { number: 1, outcome: "carry", ratifyStatus: "ratify" } : r));
    expect((await close(await body({ rows: first }))).status).toBe(201);
    await recordClear();
    // The 2029 convention (in Committee settings now) is not the one that passed it: the copy must not take its name or date.
    const fall = { name: "Fall Convention", date: "2026-10-01" };
    await t.db
      .prepare("UPDATE sets SET config_json = json_set(config_json, '$.convention', json(?)) WHERE id = 'mini'")
      .bind(JSON.stringify(fall))
      .run();
    const res = await close(
      await body({
        expected: { cycle: "2029", convention: fall },
        cycle: "2031",
        rows: [
          { number: 5, outcome: "carry", ratifyStatus: "ratify", note: "Not reached" },
          { number: 6, outcome: "close" },
        ],
      }),
    );
    expect(res.status).toBe(201);
    // The first close carried A as D (to ratify) and C as E; this one carries D again as F.
    const e = (await snapshotSet()).proposals.find((p) => p.id === "F")!;
    expect(e).toMatchObject({
      status: "ratify",
      passedFirst: "2027",
      cycle: "2031",
      origin: "Carried forward from #5 (D), 2029, passed-first 2027: Not reached",
    });
    expect(e.statusHistory).toEqual([
      expect.objectContaining({ status: "ratify", date: "2026-04-15", note: "Passed first at Spring Convention" }),
    ]);
  });

  it("a convention in Committee settings dated after today is not the one that passed it: the first passage is recorded today, in the closing cycle", async () => {
    await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.convention.date', '2027-04-15') WHERE id = 'mini'").run();
    const rows = ROWS.map((r) => (r.number === 1 ? { number: 1, outcome: "carry", ratifyStatus: "ratify" } : r));
    expect((await close(await body({ rows, expected: { cycle: "2027", convention: { ...CONVENTION, date: "2027-04-15" } } }))).status).toBe(
      201,
    );
    const d = (await snapshotSet()).proposals.find((p) => p.id === "D")!;
    expect(d.statusHistory).toEqual([expect.objectContaining({ date: NOW.slice(0, 10), note: "Passed first in 2027" })]);
  });

  it("a re-carried passed-first item whose first-passage record is missing names its first cycle, dated today", async () => {
    const first = ROWS.map((r) => (r.number === 1 ? { number: 1, outcome: "carry", ratifyStatus: "ratify" } : r));
    expect((await close(await body({ rows: first }))).status).toBe(201);
    await recordClear();
    await t.db.prepare("DELETE FROM status_events WHERE proposal_id = 'D'").run();
    expect(
      (
        await close(
          await body({
            expected: { cycle: "2029", convention: CONVENTION },
            cycle: "2031",
            rows: [
              { number: 5, outcome: "carry", ratifyStatus: "ratify" },
              { number: 6, outcome: "close" },
            ],
          }),
        )
      ).status,
    ).toBe(201);
    const f = (await snapshotSet()).proposals.find((p) => p.id === "F")!;
    expect(f.statusHistory).toEqual([expect.objectContaining({ date: NOW.slice(0, 10), note: "Passed first in 2027" })]);
  });

  it("an unfiled idea's cycle label does not block a new cycle: only filed proposals name past cycles", async () => {
    await t.db.batch([
      t.db
        .prepare(
          "INSERT INTO proposals (set_id, id, number, filed_rev, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('mini', '~idea', NULL, NULL, '2031', 'Pat Member', 'discussing', 1, ?, ?)",
        )
        .bind(NOW, NOW),
      t.db
        .prepare(
          "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('mini', '~idea', 1, 'Pat Member', 'create', 'Idea', '[]', '{}', '[]', '[]', ?)",
        )
        .bind(NOW),
    ]);
    expect((await close(await body({ cycle: "2031" }))).status).toBe(201);
  });
});

describe("new-term: what goes together", () => {
  const add = (id: string, number: number) =>
    addProposal(t.db, { set: "mini", id, number, changes: { bylaws: TEXT.replace("Two.", `Two, says ${id}.`) }, status: "discussing" });
  const tie = async (n: number, other: string) => {
    const seen = (
      await one<{ n: number }>(
        "SELECT COALESCE(MAX(id), 0) AS n FROM status_events WHERE event_kind = 'goes-with' AND proposal_id IN (?, (SELECT id FROM proposals WHERE number = ?))",
        other,
        n,
      )
    ).n;
    const res = await call(`/api/proposal/${n}/goes-with`, { set: "mini", add: other, seen }, CHAIR);
    expect(res.status, await res.text()).toBe(201);
  };

  it("gives the copies carried together a new group each, and one carried alone none", async () => {
    for (const [i, id] of ["D", "E", "F", "G"].entries()) await add(id, 5 + i);
    // A, B and C go together (A closes); D and E (E closes); F and G.
    await tie(1, "B");
    await tie(1, "C");
    await tie(5, "E");
    await tie(7, "G");
    const old = await all("SELECT id, group_id FROM proposals WHERE group_id IS NOT NULL ORDER BY number");
    const carried = [2, 3, 5, 7, 8];
    const rows = [1, 2, 3, 4, 5, 6, 7, 8].map((number) => ({ number, outcome: carried.includes(number) ? "carry" : "close" }));
    const res = await close(await body({ rows }));
    expect(res.status, await res.text()).toBe(201);

    // The closed proposals keep theirs: nothing of the closed cycle changes.
    expect(await all("SELECT id, group_id FROM proposals WHERE cycle = '2027' AND group_id IS NOT NULL ORDER BY number")).toEqual(old);
    const copies = (await snapshotSet()).proposals.filter((p) => p.cycle === "2029");
    const [b, c, d, f, g] = copies.map((p) => p.id);
    expect(copies.map((p) => p.goesWith)).toEqual([[c], [b], undefined, [g], [f]]);
    expect(d).toBeDefined();
    const groups = await all<{ group_id: number }>("SELECT group_id FROM proposals WHERE cycle = '2029' AND group_id IS NOT NULL");
    const fresh = new Set(groups.map((x) => x.group_id));
    expect(fresh.size).toBe(2);
    for (const x of old) expect(fresh.has((x as { group_id: number }).group_id)).toBe(false);
  });
});
