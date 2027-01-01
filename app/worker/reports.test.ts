// POST /api/report-order, POST /api/meeting-order and POST /api/proposal/<n>/minority-report (SPEC §5; §10; §20): who may set the package order and sign a
// minority report, what a stale read or a lost role does, and that a signature is the caller's own.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { isNoChange, minorityView } from "../core/minority";
import { addMember, addProposal, addStatusEvent } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { KEY, afterBatch, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const CHAIR = "chair@example.org";
const OTHER_CHAIR = "other-chair@example.org";
const PAT = "pat@example.org";
const ALT = "alt@example.org";
const { call, deps, afterRead } = writeKit(() => t.db);

const config = (id: string, extra = "") => `v: 2
id: ${id}
name: ${id} committee
short: ${id}
cycle: "2027"
documents:
  - { id: bylaws, file: bylaws.md, title: Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: recommended, label: Recommended, applies_to: [proposal], decided: true, in_package: true, roles: [chair] }
  - { id: not-recommended, label: Not recommended, applies_to: [proposal], decided: true, roles: [chair] }
${extra}`;
const stored = async (id = "mini") =>
  JSON.parse(
    (await t.db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(id).first<{ config_json: string }>())!.config_json,
  ) as Record<string, unknown>;
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;

beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
  for (const id of ["mini", "other"])
    expect(
      (
        await call(
          "/api/admin/import-set",
          { config: config(id, id === "mini" ? 'report_order: ["2", "1"]\n' : ""), files: { "bylaws.md": "# Bylaws\n\nOne.\n" } },
          ROOT,
        )
      ).status,
    ).toBe(201);
  await addMember(t.db, { fingerprint: await fingerprint(CHAIR, KEY), name: "Chris Chair", roles: { mini: "chair" } });
  await addMember(t.db, { fingerprint: await fingerprint(OTHER_CHAIR, KEY), name: "Olive Other", roles: { other: "chair" } });
  await addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), name: "Pat Member", roles: { mini: "member" } });
  await addMember(t.db, { fingerprint: await fingerprint(ALT, KEY), name: "Alex Alt", roles: { mini: "alternate" } });
});

describe.each([
  ["report order", "/api/report-order", "report_order"],
  ["meeting order", "/api/meeting-order", "agenda_order"],
])("%s", (_name, path, key) => {
  beforeEach(async () => {
    const { report_order, ...rest } = await stored();
    await t.db
      .prepare("UPDATE sets SET config_json = ? WHERE id = 'mini'")
      .bind(JSON.stringify({ ...rest, [key]: report_order }))
      .run();
  });
  const order = (body: Record<string, unknown>, as = CHAIR, d = deps()) =>
    call(path, { set: "mini", expected: ["2", "1"], order: ["1", "3", "2"], ...body }, as, d);

  it("the chair of the set saves the order, and nothing else in the config changes", async () => {
    const before = await stored();
    const v = await version();
    const res = await order({});
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, config: { [key]: ["1", "3", "2"] }, dataVersion: v + 1 });
    expect(await stored()).toEqual({ ...before, [key]: ["1", "3", "2"] });
    expect(await version()).toBe(v + 1);
  });

  it("an admin may save it too, and a set with no order yet is read as expected null", async () => {
    expect((await order({ set: "other", expected: null, order: ["5"] }, ROOT)).status).toBe(201);
    expect((await stored("other"))[key]).toEqual(["5"]);
  });

  it.each([
    ["the chair of another set", OTHER_CHAIR],
    ["a member", PAT],
    ["an alternate", ALT],
  ])("refuses %s (403) and writes nothing, even for a set that does not exist", async (_, as) => {
    const before = await stored();
    expect((await order({}, as)).status).toBe(403);
    expect((await order({ set: "nope" }, as)).status).toBe(403);
    expect(await stored()).toEqual(before);
  });

  it("a stale expected is a conflict (409) and the order is unchanged", async () => {
    expect((await order({ expected: ["1", "2"] })).status).toBe(409);
    expect((await order({ expected: null })).status).toBe(409);
    expect((await stored())[key]).toEqual(["2", "1"]);
  });

  it("a config that changed between the read and the commit is a conflict (409)", async () => {
    const raced = afterRead("SELECT config_json FROM sets", () =>
      t.db.prepare("UPDATE sets SET config_json = replace(config_json, '\"2027\"', '\"2099\"') WHERE id = 'mini'").run(),
    );
    const v = await version();
    expect((await order({}, CHAIR, deps({ db: raced }))).status).toBe(409);
    expect(await version()).toBe(v);
    expect((await stored())[key]).toEqual(["2", "1"]);
  });

  it("a chair removed between the read and the commit is refused (403) and nothing is written", async () => {
    const raced = afterRead("SELECT config_json FROM sets", () =>
      t.db.prepare("DELETE FROM member_roles WHERE set_id = 'mini' AND role = 'chair'").run(),
    );
    expect((await order({}, CHAIR, deps({ db: raced }))).status).toBe(403);
    expect((await stored())[key]).toEqual(["2", "1"]);
  });

  it("refuses an order the validator or the shape rejects, and a duplicate id (400)", async () => {
    const before = await stored();
    for (const bad of [["1", "1"], [""], ["a b"], Array.from({ length: 501 }, (_, i) => String(i + 1)), "1,2", [1], null])
      expect([(await order({ order: bad })).status, bad]).toEqual([400, bad]);
    for (const extra of [{ expected: "2" }, { expected: [2] }, { statuses: [] }, { cycle: "2028" }])
      expect((await order(extra)).status).toBe(400);
    expect((await call(path, { set: "mini", order: ["1"] }, CHAIR)).status).toBe(400);
    expect(await stored()).toEqual(before);
  });

  it("a set that does not exist is 404 for an admin", async () => {
    expect((await order({ set: "nope", expected: null }, ROOT)).status).toBe(404);
  });
});

describe("minority report signatures", () => {
  const sign = (body: Record<string, unknown> = {}, as = PAT, n = 1, d = deps()) =>
    call(
      `/api/proposal/${n}/minority-report`,
      { set: "mini", action: "sign", ...(body["action"] === undefined || body["action"] === "sign" ? { for: "P", rev: 1 } : {}), ...body },
      as,
      d,
    );
  const signers = async (n = 1) =>
    (
      await t.db
        .prepare(
          "SELECT s.name, s.fingerprint FROM minority_signers s JOIN proposals p ON p.set_id = s.set_id AND p.id = s.proposal_id WHERE p.number = ? ORDER BY s.rowid",
        )
        .bind(n)
        .all<{ name: string; fingerprint: string }>()
    ).results;
  const idOf = async (email: string) =>
    (await t.db
      .prepare("SELECT id FROM members WHERE fingerprint = ?")
      .bind(await fingerprint(email, KEY))
      .first<{ id: number }>())!.id;
  const TEXT = "# Bylaws\n\nOne.\n";

  beforeEach(async () => {
    await addProposal(t.db, { set: "mini", id: "P", number: 2, changes: { bylaws: TEXT.replace("One.", "Eins.") } });
    await addProposal(t.db, { set: "mini", id: "M", number: 1, changes: { bylaws: "# Bylaws\n\nUno.\n" }, minorityReport: { for: "P" } });
  });

  it("a member signs for themselves: the signer is the verified caller, named as the roster names them, and no address or fingerprint comes back", async () => {
    const v = await version();
    const res = await sign();
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: true, dataVersion: v + 1 });
    for (const leak of [PAT, await fingerprint(PAT, KEY)]) expect(text).not.toContain(leak);
    expect((await signers()).map((r) => [r.name, r.fingerprint])).toEqual([["Pat Member", await fingerprint(PAT, KEY)]]);
    expect((await assembleSnapshot(t.db)).sets.find((x) => x.id === "mini")!.proposals.find((x) => x.id === "M")!.minorityReport).toEqual({
      for: "P",
      declaredAt: expect.any(String),
      signers: [{ name: "Pat Member" }],
    });
  });

  it("a chair may sign too, and there is no way to name someone else: sign takes no id and no name", async () => {
    expect((await sign({}, CHAIR)).status).toBe(201);
    expect((await signers()).map((r) => r.name)).toEqual(["Chris Chair"]);
    for (const extra of [{ id: await idOf(ALT) }, { name: "Someone Else" }, { email: ALT }, { signer: "x" }])
      expect([(await sign(extra)).status, extra]).toEqual([400, extra]);
    expect((await signers()).map((r) => r.name)).toEqual(["Chris Chair"]);
  });

  it("signing twice is idempotent: one signature, no second version bump", async () => {
    expect((await sign()).status).toBe(201);
    const v = await version();
    const again = await sign();
    expect([again.status, (await json(again))["dataVersion"]]).toEqual([201, null]);
    expect(await signers()).toHaveLength(1);
    expect(await version()).toBe(v);
  });

  it("is allowed after the text is locked", async () => {
    for (const lock of ["considering", "decided"]) {
      await t.db.prepare("UPDATE proposals SET lock_state = ? WHERE id = 'M'").bind(lock).run();
      await t.db.prepare("DELETE FROM minority_signers").run();
      expect([lock, (await sign()).status]).toEqual([lock, 201]);
    }
  });

  it("a member takes their own name off, and no one else's; taking it off twice is a no-op", async () => {
    await sign();
    await sign({}, CHAIR);
    const v = await version();
    expect((await sign({ action: "unsign" })).status).toBe(201);
    expect((await signers()).map((r) => r.name)).toEqual(["Chris Chair"]);
    const again = await sign({ action: "unsign" });
    expect([again.status, (await json(again))["dataVersion"]]).toEqual([201, null]);
    expect(await version()).toBe(v + 1);
    expect((await sign({ action: "unsign", id: await idOf(CHAIR) })).status).toBe(400); // unsign is the caller's own
  });

  it("anyone who still holds a role in the set may withdraw their own signature, so a member reduced to alternate or non-voting can; no role, no say", async () => {
    const put = async (email: string) =>
      t.db
        .prepare("INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, created_at) VALUES ('mini', 'M', ?, 'x', 'n')")
        .bind(await fingerprint(email, KEY))
        .run();
    await put(ALT);
    expect((await sign({ action: "unsign" }, ALT)).status).toBe(201);
    expect(await signers()).toHaveLength(0);
    await t.db
      .prepare("UPDATE member_roles SET role = 'nonvoting' WHERE set_id = 'mini' AND fingerprint = ?")
      .bind(await fingerprint(PAT, KEY))
      .run();
    await put(PAT);
    expect((await sign({ action: "unsign" })).status).toBe(201);
    expect(await signers()).toHaveLength(0);
    await put(OTHER_CHAIR); // a signature of someone with no part in this set stays put
    expect((await sign({ action: "unsign" }, OTHER_CHAIR)).status).toBe(403);
    expect(await signers()).toHaveLength(1);
    expect((await sign({}, ALT)).status).toBe(403); // withdrawing is not signing
  });

  it("a signature outlives its signer's roster entry: it stays in the snapshot", async () => {
    await sign();
    await t.db
      .prepare("DELETE FROM member_roles WHERE fingerprint = ?")
      .bind(await fingerprint(PAT, KEY))
      .run();
    await t.db
      .prepare("DELETE FROM members WHERE fingerprint = ?")
      .bind(await fingerprint(PAT, KEY))
      .run();
    expect(await signers()).toHaveLength(1);
    expect(
      (await assembleSnapshot(t.db)).sets.find((x) => x.id === "mini")!.proposals.find((x) => x.id === "M")!.minorityReport!.signers,
    ).toContainEqual({ name: "Pat Member" });
    expect((await sign({ action: "unsign" })).status).toBe(403); // not on the list any more
  });

  it("no one removes another's signature: there is no remove action, so the chair cannot either (RONR 51:66, the signers' own report)", async () => {
    await sign();
    for (const as of [CHAIR, ROOT]) expect([as, (await sign({ action: "remove", id: await idOf(PAT) }, as)).status]).toEqual([as, 400]);
    expect(await signers()).toHaveLength(1);
  });

  it.each([
    ["an alternate", ALT],
    ["the chair of another set", OTHER_CHAIR],
    ["an admin with no role in the set", ROOT],
  ])("refuses %s (403) before anything is read, and writes nothing", async (_, as) => {
    const v = await version();
    expect((await sign({}, as)).status).toBe(403);
    expect((await sign({}, as, 99)).status).toBe(403);
    if (as !== ALT) expect((await sign({ action: "unsign" }, as)).status).toBe(403); // an alternate may withdraw (below), not sign
    expect(await signers()).toHaveLength(0);
    expect(await version()).toBe(v);
  });

  it("is refused (409 not-permitted) when the set's rule bars minority reports, whatever the instance says; unsign still works", async () => {
    await sign();
    await t.db
      .prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":false}')) WHERE id = 'mini'")
      .run();
    const res = await sign({}, CHAIR);
    expect([res.status, await json(res)]).toEqual([409, { error: "not-permitted" }]);
    expect(await signers()).toHaveLength(1);
    expect((await sign({ action: "unsign" })).status).toBe(201);
    expect(await signers()).toHaveLength(0);
  });

  it("the instance's rule applies when the set has none, and the set's own rule wins over it", async () => {
    await t.db.prepare('UPDATE instance_settings SET minority_report_json = \'{"allowed":false,"minSigners":1}\'').run();
    expect((await sign()).status).toBe(409);
    await t.db
      .prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":true}')) WHERE id = 'mini'")
      .run();
    expect((await sign()).status).toBe(201);
  });

  it("needs a proposal that carries a minority report (409), that exists (404), and that is open to sign (409)", async () => {
    expect([(await sign({}, PAT, 2)).status, (await json(await sign({}, PAT, 2)))["error"]]).toEqual([409, "not-minority-report"]);
    expect((await sign({}, PAT, 77)).status).toBe(404);
    await t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'M'").run();
    const res = await sign();
    expect([res.status, await json(res)]).toEqual([409, { error: "not-open" }]);
    expect(await signers()).toHaveLength(0);
  });

  const nextCycle = () => t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.cycle', '2028') WHERE id = 'mini'").run();
  const setState = (state: string) => t.db.prepare("UPDATE proposals SET state = ? WHERE id = 'M'").bind(state).run();

  it("leaves the names of a closed cycle as they are, whatever became of the report (409 closed)", async () => {
    await sign();
    const v = await version();
    await setState("cycle-closed");
    const res = await sign({ action: "unsign" });
    expect([res.status, await json(res)]).toEqual([409, { error: "closed" }]);
    await nextCycle();
    for (const state of ["withdrawn", "folded", "cycle-closed"]) {
      await setState(state);
      expect([state, (await json(await sign({ action: "unsign" })))["error"]]).toEqual([state, "closed"]);
    }
    expect(await signers()).toHaveLength(1);
    expect(await version()).toBe(v);
  });

  it("lets a person take their name off a withdrawn or folded report while the cycle is open, a relabel of it included", async () => {
    await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.cycle', ' 2027 ') WHERE id = 'mini'").run();
    for (const state of ["withdrawn", "folded"]) {
      await setState("open");
      await sign();
      await setState(state);
      expect([state, (await sign({ action: "unsign" })).status]).toEqual([state, 201]);
      expect(await signers()).toHaveLength(0);
    }
  });

  it.each([
    ["the cycle closes", () => setState("cycle-closed")],
    ["the set moves to another cycle", nextCycle],
  ])("keeps the name when %s between the read and the write", async (_, meanwhile) => {
    await sign();
    const raced = await sign({ action: "unsign" }, PAT, 1, deps({ db: afterBatch(t.db, 2, meanwhile) }));
    expect([raced.status, await json(raced)]).toEqual([409, { error: "closed" }]);
    expect(await signers()).toHaveLength(1);
  });

  it("refuses a body that is not one of the four actions, names no set, or carries another field (400)", async () => {
    for (const body of [
      { action: "file" },
      { action: undefined },
      { set: undefined },
      { set: "No Such" },
      { extra: 1 },
      { action: "sign", id: 1 },
      { action: "unsign", id: 1 },
    ])
      expect([(await sign(body, CHAIR)).status, body]).toEqual([400, body]);
    expect(await signers()).toHaveLength(0);
  });

  it("a role lost between the read and the commit is a refusal (403), a rule changed in between a conflict (409): nothing is written either way", async () => {
    const lost = afterBatch(t.db, 2, () => t.db.prepare("DELETE FROM member_roles WHERE set_id = 'mini' AND role = 'member'").run());
    expect((await sign({}, PAT, 1, deps({ db: lost }))).status).toBe(403);
    const flipped = afterBatch(t.db, 2, () =>
      t.db
        .prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":false}')) WHERE id = 'mini'")
        .run(),
    );
    expect((await sign({}, CHAIR, 1, deps({ db: flipped }))).status).toBe(409);
    expect(await signers()).toHaveLength(0);
  });
});

describe("declaring and withdrawing a minority report", () => {
  const post = (n: number, body: Record<string, unknown>, as = PAT, d = deps()) =>
    call(`/api/proposal/${n}/minority-report`, { set: "mini", ...body }, as, d);
  const declare = (n = 3, forId = "P", as = PAT, d = deps(), extra: Record<string, unknown> = {}) =>
    post(n, { action: "declare", for: forId, rev: 1, ...extra }, as, d);
  const report = (id = "D") =>
    t.db
      .prepare("SELECT for_id, declarer_fingerprint, declarer_name FROM minority_reports WHERE set_id = 'mini' AND proposal_id = ?")
      .bind(id)
      .first();
  const signers = async (id = "D") =>
    (
      await t.db
        .prepare("SELECT name, fingerprint, note FROM minority_signers WHERE set_id = 'mini' AND proposal_id = ? ORDER BY rowid")
        .bind(id)
        .all<{ name: string; fingerprint: string; note: string | null }>()
    ).results;
  const code = async (res: Response) => [res.status, (await json(res))["error"]];
  const decide = (id: string, lock = "decided") =>
    t.db.prepare("UPDATE proposals SET lock_state = ? WHERE set_id = 'mini' AND id = ?").bind(lock, id).run();

  beforeEach(async () => {
    await addProposal(t.db, {
      set: "mini",
      id: "P",
      number: 1,
      status: "discussing",
      changes: { bylaws: "# Bylaws\n\nEins.\n" },
      author: "Ann Author",
    });
    await addProposal(t.db, {
      set: "mini",
      id: "P.a1",
      number: 2,
      status: "pending",
      parent: "P",
      changes: { bylaws: "# Bylaws\n\nZwei.\n" },
    });
    await addProposal(t.db, {
      set: "mini",
      id: "D",
      number: 3,
      status: "discussing",
      changes: { bylaws: "# Bylaws\n\nDrei.\n" },
      author: "Ann Author",
    }); // someone else's proposal
    await addProposal(t.db, { set: "other", id: "O", number: 4, changes: { bylaws: "# Bylaws\n\nVier.\n" } });
    await decide("P");
    await decide("P.a1");
  });

  describe("a report that asks for no change, filed and declared at once", () => {
    const draft = { title: "Minority report on #P", sections: [{ heading: "Why", text: "It costs too much." }], changes: [] };
    const file = (over: Record<string, unknown> = {}, as = PAT, d = deps()) =>
      call("/api/propose", { set: "mini", ...draft, minorityFor: "P", ...over }, as, d);
    const rows = async () => (await t.db.prepare("SELECT COUNT(*) AS n FROM proposals").first<{ n: number }>())!.n;
    const KEYED = { filingKey: "0b6f0f0e-6d0c-4c1e-9d3a-3f6c2f1f5a77" };
    const barred = () =>
      t.db
        .prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":false}')) WHERE id = 'mini'")
        .run();

    it("commits the proposal, its declaration and the one signature together", async () => {
      const v = await version();
      const res = await file();
      const body = await json(res);
      expect([res.status, body["revision"], body["dataVersion"]]).toEqual([201, 1, v + 1]);
      const id = String(body["id"]);
      expect(await report(id)).toEqual({ for_id: "P", declarer_fingerprint: await fingerprint(PAT, KEY), declarer_name: "Pat Member" });
      expect((await signers(id)).map((r) => r.name)).toEqual(["Pat Member"]);
      const p = (await assembleSnapshot(t.db)).sets.find((x) => x.id === "mini")!.proposals.find((x) => x.id === id)!;
      expect([p.author, isNoChange(p), p.state]).toEqual(["Pat Member", true, "open"]);
    });

    it("returns the first report when the same filing key is sent again", async () => {
      const first = await json(await file(KEYED));
      const n = await rows();
      expect(await json(await file(KEYED))).toEqual(first);
      expect(await rows()).toBe(n);
      expect(await code(await file({ ...KEYED, title: "Other" }))).toEqual([409, "filing-key-used"]);
    });

    it("refuses an empty change without a target, and a target with wording or anything that belongs to wording", async () => {
      const n = await rows();
      expect((await file({ minorityFor: undefined })).status).toBe(400);
      const sha = await sha256Hex("x");
      for (const over of [
        { changes: [{ doc: "bylaws", baseSha: sha, text: "# Bylaws\n\nEins.\n" }] },
        { parent: 1 },
        { refiledFrom: 1 },
        { suggestionOffer: "x" },
        { alternatives: ["P"] },
        { blanks: { x: { label: "X", candidates: ["1"] } } },
        { condition: "If #1 fails" },
        { minorityFor: 1 },
        { minorityFor: "#P" },
      ])
        expect([over, (await file(over)).status]).toEqual([over, 400]);
      for (const as of [ALT, OTHER_CHAIR]) expect(await code(await file({}, as))).toEqual([403, "forbidden"]);
      expect(await rows()).toBe(n);
    });

    it("refuses a target that is a report, withdrawn, an amendment, in another set or undecided, and a rule that bars it", async () => {
      const first = String((await json(await file()))["id"]);
      const n = await rows();
      for (const minorityFor of [first, "P.a1", "O", "ZZ"])
        expect([minorityFor, await code(await file({ minorityFor }))]).toEqual([minorityFor, [409, "bad-target"]]);
      expect(await code(await file({ minorityFor: "D" }))).toEqual([409, "not-decided"]);
      await barred();
      expect(await code(await file())).toEqual([409, "not-permitted"]);
      await t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'P'").run();
      expect(await code(await file())).toEqual([409, "bad-target"]);
      expect(await rows()).toBe(n);
    });

    it("asks for the template's required headings", async () => {
      await t.db
        .prepare(
          'UPDATE sets SET config_json = json_set(config_json, \'$.template\', json(\'[{"heading":"Reason","required":true,"role":"rationale"}]\')) WHERE id = \'mini\'',
        )
        .run();
      expect((await file()).status).toBe(400);
      expect((await file({ sections: [{ heading: "Reason", text: "Cost." }] })).status).toBe(201);
    });

    it.each([
      ["the target reopened", () => decide("P", "considering"), [409, "not-decided"]],
      ["the rule turned off", barred, [409, "not-permitted"]],
      [
        "the member removed",
        () => t.db.prepare("DELETE FROM member_roles WHERE set_id = 'mini' AND role = 'member'").run(),
        [403, "forbidden"],
      ],
    ] as Array<[string, () => Promise<unknown>, unknown]>)(
      "writes nothing with %s between the check and the commit",
      async (_, action, refusal) => {
        const n = await rows();
        const db = afterRead("SELECT id FROM proposals WHERE set_id = ? AND number IS NOT NULL", action);
        expect(await code(await file({}, PAT, deps({ db })))).toEqual(refusal);
        expect(await rows()).toBe(n);
      },
    );

    it("cannot be left an ordinary proposal: the declaration stays, and its author withdraws and restores it", async () => {
      const { id, number } = (await json(await file())) as { id: string; number: number };
      expect(await code(await post(number, { action: "undeclare" }))).toEqual([409, "no-change-report"]);
      expect(await report(id)).not.toBeNull();
      for (const action of ["withdraw", "restore"])
        expect((await call(`/api/proposal/${number}/withdraw`, { set: "mini", expectedRev: 1, action }, PAT)).status).toBe(201);
      expect(await report(id)).not.toBeNull();
    });
  });

  it("a member declares a proposal for a decided one, on someone else's proposal, and is its first signer", async () => {
    const v = await version();
    const res = await declare();
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, dataVersion: v + 1 });
    expect(await report()).toEqual({ for_id: "P", declarer_fingerprint: await fingerprint(PAT, KEY), declarer_name: "Pat Member" });
    expect((await signers()).map((r) => [r.name, r.fingerprint, r.note])).toEqual([["Pat Member", await fingerprint(PAT, KEY), null]]);
    expect((await assembleSnapshot(t.db)).sets.find((x) => x.id === "mini")!.proposals.find((x) => x.id === "D")!.minorityReport).toEqual({
      for: "P",
      declaredBy: "Pat Member",
      declaredAt: expect.any(String),
      signers: [{ name: "Pat Member" }],
    });
  });

  it("refuses to declare the committee's own recommendation (409 in-package), but lets a dissent be written against one", async () => {
    expect(
      (
        await call(
          "/api/status",
          { set: "mini", number: 3, event: "status", status: "recommended", expectedRev: 1, consensus: true },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    const v = await version();
    expect(await code(await declare(3, "P"))).toEqual([409, "in-package"]);
    expect(await report()).toBeNull();
    expect(await version()).toBe(v);
    await addStatusEvent(t.db, { set: "mini", proposal: "P", status: "recommended", boundRev: 1, consensus: true });
    await addProposal(t.db, { set: "mini", id: "E", number: 5, changes: { bylaws: "# Bylaws\n\nFuenf.\n" } });
    expect((await declare(5, "P")).status).toBe(201);
  });

  it("checks package statuses even without a deciding event and during config replacement", async () => {
    // An ordinary status, not a decision, which one configuration puts in the report.
    const listing = (packaged: boolean) =>
      config("mini", `  - { id: listed, label: Listed, applies_to: [proposal], in_package: ${packaged}, roles: [chair] }\n`);
    const replace = (packaged: boolean) => call("/api/admin/import-set", { config: listing(packaged), files: {} }, ROOT);

    await decide("P", "draft");
    await decide("P.a1", "draft");
    expect((await replace(true)).status).toBe(201);
    expect((await call("/api/status", { set: "mini", number: 3, event: "status", status: "listed" }, CHAIR)).status).toBe(201);
    await decide("P");
    expect(await code(await declare())).toEqual([409, "in-package"]);

    await decide("P", "draft");
    expect((await replace(false)).status).toBe(201);
    await decide("P");
    expect((await declare()).status).toBe(201);
    await decide("P", "draft");
    const refused = await replace(true);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("a declared minority report cannot be among the recommended proposals");
  });

  it("refuses a recommendation recorded on a declared minority report (409 minority-report), and an ordinary status still goes through", async () => {
    expect((await declare()).status).toBe(201);
    const record = (status: string) =>
      call("/api/status", { set: "mini", number: 3, event: "status", status, expectedRev: 1, consensus: true }, CHAIR);
    expect(await code(await record("recommended"))).toEqual([409, "minority-report"]);
    expect(
      (await t.db.prepare("SELECT COUNT(*) AS n FROM status_events WHERE set_id = 'mini' AND proposal_id = 'D'").first<{ n: number }>())!.n,
    ).toBe(0);
  });

  it("a declaration may carry the declarer's note (RONR 51:71)", async () => {
    expect((await declare(3, "P", CHAIR, deps(), { note: "Except the second paragraph" })).status).toBe(201);
    expect((await signers()).map((r) => [r.name, r.note])).toEqual([["Chris Chair", "Except the second paragraph"]]);
  });

  it.each([
    ["an alternate", ALT],
    ["the chair of another set", OTHER_CHAIR],
    ["an admin with no role in the set", ROOT],
    ["a stranger on the roster with no role anywhere", "stranger@example.org"],
  ])("refuses %s (403) before anything is read, and writes nothing", async (_, as) => {
    if (as === "stranger@example.org") await addMember(t.db, { fingerprint: await fingerprint(as, KEY), name: "Sam Stranger" });
    const v = await version();
    expect((await declare(3, "P", as)).status).toBe(403);
    expect((await declare(99, "P", as)).status).toBe(403);
    expect((await post(3, { action: "undeclare" }, as)).status).toBe(403);
    expect(await report()).toBeNull();
    expect(await version()).toBe(v);
  });

  it("refuses a proposal of another set, an amendment, and one the committee has not decided", async () => {
    expect(await code(await declare(3, "O"))).toEqual([409, "bad-target"]);
    expect(await code(await declare(3, "Z"))).toEqual([409, "bad-target"]);
    expect(await code(await declare(3, "P.a1"))).toEqual([409, "bad-target"]);
    await t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'P'").run(); // decided, then withdrawn: not offered in the page either
    expect(await code(await declare(3, "P"))).toEqual([409, "bad-target"]);
    await t.db.prepare("UPDATE proposals SET state = 'open' WHERE id = 'P'").run();
    await decide("P", "considering");
    expect(await code(await declare())).toEqual([409, "not-decided"]);
    expect(await report()).toBeNull();
  });

  // SPEC §5: the signers ask the body to adopt what the committee decided against.
  it("declares a proposal for its own decision (for_id = proposal_id), once", async () => {
    await decide("D");
    const v = await version();
    expect((await declare(3, "D")).status).toBe(201);
    expect(await report()).toMatchObject({ for_id: "D", declarer_name: "Pat Member" });
    expect((await signers()).map((r) => r.name)).toEqual(["Pat Member"]);
    expect(await version()).toBe(v + 1);
    expect(await code(await declare(3, "D"))).toEqual([409, "already-declared"]); // a lost answer sent again
    expect((await declare(3, "D", CHAIR)).status).toBe(409);
    expect((await post(3, { action: "sign", for: "D", rev: 1 }, CHAIR)).status).toBe(201);
    await addProposal(t.db, { set: "mini", id: "E", number: 5, changes: { bylaws: "# Bylaws\n\nFuenf.\n" } });
    expect(await code(await declare(5, "D"))).toEqual([409, "bad-target"]); // a report is never answered
  });

  it("refuses its own decision when there is none (not-decided), it is in the package (in-package), or another answers it", async () => {
    expect(await code(await declare(3, "D"))).toEqual([409, "not-decided"]);
    await t.db.prepare("UPDATE proposals SET status_id = 'recommended', lock_state = 'decided' WHERE id = 'D'").run();
    expect(await code(await declare(3, "D"))).toEqual([409, "in-package"]);
    await t.db.prepare("UPDATE proposals SET status_id = 'discussing' WHERE id = 'D'").run();
    await addProposal(t.db, { set: "mini", id: "E", number: 5, changes: { bylaws: "# Bylaws\n\nFuenf.\n" } });
    await decide("E");
    await decide("D", "draft");
    expect((await declare(5, "P")).status).toBe(201);
    await t.db.prepare("UPDATE minority_reports SET for_id = 'D' WHERE proposal_id = 'E'").run();
    await decide("D");
    expect(await code(await declare(3, "D"))).toEqual([409, "already-answered"]);
    expect(await report()).toBeNull();
  });

  it("refuses its own decision reopened while the declaration was being written", async () => {
    await decide("D");
    const raced = afterBatch(t.db, 2, () => decide("D", "considering"));
    expect((await declare(3, "D", PAT, deps({ db: raced }))).status).toBe(409);
    expect(await report()).toBeNull();
  });

  it("lets the committee reopen a self-declared decision, which leaves the report reconsidered, and never recommend it", async () => {
    const record = (body: Record<string, unknown>) => call("/api/status", { set: "mini", number: 3, expectedRev: 1, ...body }, CHAIR);
    expect((await record({ event: "status", status: "not-recommended", consensus: true })).status).toBe(201);
    expect((await declare(3, "D")).status).toBe(201);
    const view = async () => {
      const snap = await assembleSnapshot(t.db);
      const set = snap.sets.find((x) => x.id === "mini")!;
      return minorityView(
        snap,
        set,
        set.proposals.find((x) => x.id === "D")!,
      )!;
    };
    expect((await view()).reconsidered).toBe(false);
    const standing = (await t.db.prepare("SELECT MAX(id) AS id FROM status_events WHERE proposal_id = 'D'").first<{ id: number }>())!.id;
    expect((await record({ event: "status", reconsidersEventId: standing, note: "Again", expectedRev: undefined })).status).toBe(201);
    expect((await view()).reconsidered).toBe(true);
    expect(await code(await record({ event: "status", status: "recommended", consensus: true }))).toEqual([409, "minority-report"]);
    expect(await report()).toMatchObject({ for_id: "D" });
  });

  it("refuses a target that is itself a minority report, so two proposals cannot answer each other", async () => {
    await decide("D");
    await addProposal(t.db, { set: "mini", id: "E", number: 5, changes: { bylaws: "# Bylaws\n\nFünf.\n" } });
    expect((await declare(3, "P")).status).toBe(201); // D answers P
    expect(await code(await declare(5, "D"))).toEqual([409, "bad-target"]);
    await decide("E");
    await post(3, { action: "undeclare" });
    expect((await declare(5, "D")).status).toBe(201); // E answers D
    expect(await code(await declare(3, "E"))).toEqual([409, "already-answered"]); // D is answered, and E is a report: refused either way
  });

  it("refuses to declare a proposal that a minority report already answers, so reports never chain", async () => {
    await decide("D");
    await addProposal(t.db, { set: "mini", id: "E", number: 5, changes: { bylaws: "# Bylaws\n\nFünf.\n" } });
    expect((await declare(5, "D")).status).toBe(201); // E answers D
    expect(await code(await declare(3, "P"))).toEqual([409, "already-answered"]); // D, answered by E, would answer P
    expect(await report("D")).toBeNull();
  });

  it("a declaration racing a report against the substitute is refused", async () => {
    await addProposal(t.db, { set: "mini", id: "E", number: 5, changes: { bylaws: "# Bylaws\n\nFünf.\n" } });
    const raced = afterBatch(t.db, 2, () =>
      t.db.prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('mini', 'E', 'D', 'n')").run(),
    );
    expect(await code(await declare(3, "P", PAT, deps({ db: raced })))).toEqual([409, "conflict"]);
    expect(await report("D")).toBeNull();
  });

  it("refuses a second declaration, a withdrawn or folded substitute, a missing one, and a set or instance that bars minority reports", async () => {
    expect(await code(await declare(2))).toEqual([409, "bad-substitute"]); // an amendment's wording follows its parent's
    expect(await code(await declare(3, "P", PAT, deps(), { rev: 9 }))).toEqual([409, "stale-report"]);
    await t.db.prepare("UPDATE proposals SET parent_id = NULL WHERE number = 2").run();
    expect((await declare()).status).toBe(201);
    expect(await code(await declare(3, "P", CHAIR))).toEqual([409, "already-declared"]);
    for (const state of ["withdrawn", "folded"]) {
      await t.db.prepare("UPDATE proposals SET state = ? WHERE id = 'P.a1'").bind(state).run();
      expect(await code(await declare(2))).toEqual([409, "not-open"]);
    }
    expect((await declare(77)).status).toBe(404);
    await t.db.prepare("UPDATE proposals SET state = 'open' WHERE id = 'P.a1'").run();
    await t.db.prepare('UPDATE instance_settings SET minority_report_json = \'{"allowed":false,"minSigners":1}\'').run();
    expect(await code(await declare(2))).toEqual([409, "not-permitted"]);
    await t.db
      .prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":true}')) WHERE id = 'mini'")
      .run();
    expect((await declare(2)).status).toBe(201);
  });

  it("refuses a malformed body: for missing or on another action, a note that is not one line of at most 500 characters (400)", async () => {
    for (const body of [
      { action: "declare" },
      { action: "declare", for: 1 },
      { action: "sign", for: "P" },
      { action: "undeclare", for: "P" },
      { action: "undeclare", note: "x" },
      { action: "unsign", note: "x" },
      { action: "declare", for: "P", note: "a\nb" },
      { action: "declare", for: "P", note: "x".repeat(501) },
      { action: "declare", for: "P", note: "a\u0000" },
      { action: "declare", for: "P", note: "  " },
    ])
      expect([(await post(3, body)).status, body]).toEqual([400, body]);
    expect(await report()).toBeNull();
  });

  it("takes `was` on a declaration: none (null) declares, a note read from a declaration since withdrawn is stale", async () => {
    expect(await code(await declare(3, "P", PAT, deps(), { was: "Old note" }))).toEqual([409, "stale-report"]);
    expect(await report()).toBeNull();
    expect((await declare(3, "P", PAT, deps(), { was: null, note: "New note" })).status).toBe(201);
  });

  it("a declaration racing a reconsideration of the target is refused and writes nothing", async () => {
    const raced = afterBatch(t.db, 2, () => decide("P", "considering"));
    expect((await declare(3, "P", PAT, deps({ db: raced }))).status).toBe(409);
    expect(await report()).toBeNull();
    expect(await signers()).toHaveLength(0);
  });

  it("a declaration racing a withdrawal of the substitute, or a rule that bars minority reports, is refused and writes nothing", async () => {
    const withdrawn = afterBatch(t.db, 2, () => t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'D'").run());
    expect(await code(await declare(3, "P", PAT, deps({ db: withdrawn })))).toEqual([409, "conflict"]);
    await t.db.prepare("UPDATE proposals SET state = 'open' WHERE id = 'D'").run();
    const barred = afterBatch(t.db, 2, () =>
      t.db
        .prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":false}')) WHERE id = 'mini'")
        .run(),
    );
    expect(await code(await declare(3, "P", PAT, deps({ db: barred })))).toEqual([409, "conflict"]);
    expect(await report()).toBeNull();
  });

  it("an undeclare racing a new declaration by someone else is refused", async () => {
    await declare();
    const swapped = afterBatch(t.db, 2, async () => {
      await t.db.prepare("DELETE FROM minority_signers WHERE proposal_id = 'D'").run();
      await t.db
        .prepare("UPDATE minority_reports SET declarer_fingerprint = ?, declarer_name = 'Chris Chair' WHERE proposal_id = 'D'")
        .bind(await fingerprint(CHAIR, KEY))
        .run();
    });
    expect(await code(await post(3, { action: "undeclare" }, PAT, deps({ db: swapped })))).toEqual([409, "conflict"]);
    expect(await report()).not.toBeNull();
  });

  it("a signature carries a one-line note; signing again replaces it, signing with no note clears it, and a bad note is refused 400 (RONR 51:71)", async () => {
    await declare();
    const sign = (body: Record<string, unknown> = {}, as = CHAIR) => post(3, { action: "sign", for: "P", rev: 1, ...body }, as);
    expect((await sign({ note: "Except the proviso" })).status).toBe(201);
    expect((await signers()).map((r) => r.note)).toEqual([null, "Except the proviso"]);
    const v = await version();
    expect((await sign({ note: "Except the proviso" })).status).toBe(201);
    expect(await version()).toBe(v); // same note: nothing to write
    expect((await sign({ note: "Except section 2" })).status).toBe(201);
    expect((await signers()).map((r) => r.note)).toEqual([null, "Except section 2"]);
    expect((await sign()).status).toBe(201);
    expect((await signers()).map((r) => r.note)).toEqual([null, null]);
    for (const note of ["a\nb", "x".repeat(501), "", 5]) expect([(await sign({ note })).status, note]).toEqual([400, note]);
    expect(await signers()).toHaveLength(2);
  });

  it("a signature names the target and revision the signer saw, and is refused 409 stale-report when either has changed", async () => {
    await declare();
    const v = await version();
    expect(await code(await post(3, { action: "sign", for: "P", rev: 2 }, CHAIR))).toEqual([409, "stale-report"]);
    expect(await code(await post(3, { action: "sign", for: "P.a1", rev: 1 }, CHAIR))).toEqual([409, "stale-report"]);
    expect((await post(3, { action: "sign", for: "P" }, CHAIR)).status).toBe(400);
    expect(await signers()).toHaveLength(1);
    expect(await version()).toBe(v);
    const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE minority_reports SET for_id = 'P.a1' WHERE proposal_id = 'D'").run());
    expect(await code(await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR, deps({ db: raced })))).toEqual([409, "stale-report"]);
    expect(await signers()).toHaveLength(1);
  });

  it("changing a note names the note as read (`was`): one changed meanwhile, as from another tab, is refused 409 stale-report and kept", async () => {
    await declare();
    const sign = (body: Record<string, unknown>) => post(3, { action: "sign", for: "P", rev: 1, ...body }, CHAIR);
    expect((await sign({ note: "Tab two", was: null })).status).toBe(201);
    expect(await code(await sign({ note: "Tab one", was: null }))).toEqual([409, "stale-report"]);
    expect((await signers()).map((r) => r.note)).toEqual([null, "Tab two"]);
    expect((await sign({ note: "Tab one", was: "Tab two" })).status).toBe(201);
    expect((await signers()).map((r) => r.note)).toEqual([null, "Tab one"]);
    // Changed between the read and the write: the guard refuses it the same way.
    const raced = afterBatch(t.db, 2, () =>
      t.db.prepare("UPDATE minority_signers SET note = 'Raced' WHERE proposal_id = 'D' AND note = 'Tab one'").run(),
    );
    expect(
      await code(await post(3, { action: "sign", for: "P", rev: 1, note: "Mine", was: "Tab one" }, CHAIR, deps({ db: raced }))),
    ).toEqual([409, "stale-report"]);
    expect((await signers()).map((r) => r.note)).toEqual([null, "Raced"]);
    for (const was of [5, "a\nb"]) expect((await sign({ was })).status).toBe(400);
    expect((await post(3, { action: "unsign", was: null }, CHAIR)).status).toBe(400);
  });

  it("two members with the same name both sign, as two signatures", async () => {
    const TWIN = "twin@example.org";
    await addMember(t.db, { fingerprint: await fingerprint(TWIN, KEY), name: "Pat Member", roles: { mini: "member" } });
    await declare();
    expect((await post(3, { action: "sign", for: "P", rev: 1 }, TWIN)).status).toBe(201);
    expect((await signers()).map((r) => r.name)).toEqual(["Pat Member", "Pat Member"]);
  });

  it("a signature racing a withdrawal of the substitute is refused", async () => {
    await declare();
    const raced = afterBatch(t.db, 2, () => t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'D'").run());
    expect((await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR, deps({ db: raced }))).status).toBe(409);
    expect(await signers()).toHaveLength(1);
  });

  it("signing stays open after the target is reconsidered", async () => {
    await declare();
    await decide("P", "considering");
    expect((await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR)).status).toBe(201);
    expect(await signers()).toHaveLength(2);
  });

  describe("undeclaring", () => {
    const undeclare = (as = PAT, d = deps()) => post(3, { action: "undeclare" }, as, d);
    const author = "ann@example.org";
    const setAuthor = async (email: string, id = "D") =>
      t.db
        .prepare("UPDATE proposals SET proposer_fingerprint = ? WHERE set_id = 'mini' AND id = ?")
        .bind(await fingerprint(email, KEY), id)
        .run();

    it("the author withdraws another member's declaration over two signatures and can edit again", async () => {
      await addMember(t.db, { fingerprint: await fingerprint(author, KEY), name: "Ann Author", roles: { mini: "member" } });
      await setAuthor(author);
      await declare();
      await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR);
      expect(await signers()).toHaveLength(2);
      expect(await code(await undeclare(CHAIR))).toEqual([403, "forbidden"]);
      const draft = {
        set: "mini",
        expectedRev: 1,
        title: "Revised",
        sections: [],
        changes: [{ doc: "bylaws", baseSha: await sha256Hex("# Bylaws\n\nOne.\n"), text: "# Bylaws\n\nFour.\n" }],
      };
      const edit = () => call("/api/proposal/3/edit", draft, author);
      expect(await code(await edit())).toEqual([409, "minority-report"]);
      expect((await undeclare(author)).status).toBe(201);
      expect(await report()).toBeNull();
      expect(await signers()).toHaveLength(0);
      expect((await edit()).status).toBe(201);
    });

    it("an author who declared their own proposal must wait for other signers to withdraw", async () => {
      await setAuthor(PAT);
      await declare();
      await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR);
      expect(await code(await undeclare())).toEqual([409, "has-signers"]);
      expect(await signers()).toHaveLength(2);
    });

    it("an imported declaration has no declarer and cannot be withdrawn, even by a known author", async () => {
      await addProposal(t.db, { set: "mini", id: "S", number: 5, changes: {}, author: "Pat Member", minorityReport: { for: "P" } });
      for (const as of [PAT, CHAIR]) expect(await code(await post(5, { action: "undeclare" }, as))).toEqual([403, "forbidden"]);
      await setAuthor(PAT, "S");
      expect(await code(await post(5, { action: "undeclare" }))).toEqual([403, "forbidden"]);
      expect(await report("S")).not.toBeNull();
    });

    const nextCycle = () => t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.cycle', '2028') WHERE id = 'mini'").run();
    const setState = (state: string) => t.db.prepare("UPDATE proposals SET state = ? WHERE id = 'D'").bind(state).run();

    it("is refused for the declarer and the author once the cycle is closed, and every name stays (409 closed)", async () => {
      await setAuthor(CHAIR);
      await declare();
      const v = await version();
      await setState("cycle-closed");
      for (const as of [PAT, CHAIR]) expect(await code(await undeclare(as))).toEqual([409, "closed"]);
      await setState("withdrawn");
      await nextCycle();
      for (const as of [PAT, CHAIR]) expect(await code(await undeclare(as))).toEqual([409, "closed"]);
      expect(await report()).not.toBeNull();
      expect(await signers()).toHaveLength(1);
      expect(await version()).toBe(v);
    });

    it("stays open to the author on a withdrawn report while the cycle is open", async () => {
      await setAuthor(CHAIR);
      await declare();
      await setState("withdrawn");
      expect((await undeclare(CHAIR)).status).toBe(201);
      expect(await report()).toBeNull();
    });

    it.each([
      ["the cycle closes", () => setState("cycle-closed")],
      ["the set moves to another cycle", nextCycle],
    ])("writes nothing when %s between the read and the write", async (_, meanwhile) => {
      await setAuthor(CHAIR);
      await declare();
      expect(await code(await undeclare(CHAIR, deps({ db: afterBatch(t.db, 2, meanwhile) })))).toEqual([409, "closed"]);
      expect(await report()).not.toBeNull();
      expect(await signers()).toHaveLength(1);
    });

    it("changing the author between read and commit preserves the report and its signatures", async () => {
      await setAuthor(CHAIR);
      await declare();
      const raced = afterBatch(t.db, 2, () => setAuthor(PAT));
      expect(await code(await undeclare(CHAIR, deps({ db: raced })))).toEqual([409, "conflict"]);
      expect(await report()).not.toBeNull();
      expect(await signers()).toHaveLength(1);
    });

    it("the author can withdraw even if someone signs between read and commit", async () => {
      await addMember(t.db, { fingerprint: await fingerprint(author, KEY), name: "Ann Author", roles: { mini: "member" } });
      await setAuthor(author);
      await declare();
      const raced = afterBatch(t.db, 2, async () => {
        expect((await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR)).status).toBe(201);
      });
      expect((await undeclare(author, deps({ db: raced }))).status).toBe(201);
      expect(await signers()).toHaveLength(0);
    });

    it("the declarer withdraws it while the only signer, and it is gone with its signature", async () => {
      await declare();
      const v = await version();
      const res = await undeclare();
      expect([res.status, (await json(res))["dataVersion"]]).toEqual([201, v + 1]);
      expect(await report()).toBeNull();
      expect(await signers()).toHaveLength(0);
    });

    it("the declarer is refused while another has signed (has-signers), and may withdraw it once they have taken their names off", async () => {
      await declare();
      await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR);
      expect(await code(await undeclare())).toEqual([409, "has-signers"]);
      expect(await signers()).toHaveLength(2);
      expect((await post(3, { action: "unsign" }, CHAIR)).status).toBe(201);
      expect((await undeclare()).status).toBe(201);
      expect(await report()).toBeNull();
    });

    it("the chair cannot withdraw a report someone else declared, signed or not (RONR 51:64-71 gives the chair no say over it)", async () => {
      await declare();
      expect((await undeclare(CHAIR)).status).toBe(403);
      await post(3, { action: "sign", for: "P", rev: 1 }, CHAIR);
      expect((await undeclare(CHAIR)).status).toBe(403);
      expect(await report()).not.toBeNull();
      expect(await signers()).toHaveLength(2);
    });

    it("a member who did not declare is refused 403, and an undeclared proposal is 409 not-minority-report", async () => {
      const TWIN = "twin@example.org";
      await addMember(t.db, { fingerprint: await fingerprint(TWIN, KEY), name: "Pat Member", roles: { mini: "member" } });
      expect(await code(await undeclare())).toEqual([409, "not-minority-report"]);
      await declare();
      expect((await undeclare(TWIN)).status).toBe(403); // the same name is not the same person
      expect(await report()).not.toBeNull();
    });

    it.each([PAT, CHAIR])("undeclare works for %s where the rule bars minority reports", async (as) => {
      await setAuthor(CHAIR);
      await declare();
      await t.db
        .prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":false}')) WHERE id = 'mini'")
        .run();
      expect((await undeclare(as)).status).toBe(201);
      expect(await report()).toBeNull();
    });

    it("undeclare racing a new signature is refused (conflict)", async () => {
      await declare();
      const raced = afterBatch(t.db, 2, () =>
        t.db
          .prepare("INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, created_at) VALUES ('mini', 'D', ?, 'Late', 'n')")
          .bind("f".repeat(64))
          .run(),
      );
      expect(await code(await undeclare(PAT, deps({ db: raced })))).toEqual([409, "conflict"]);
      expect(await report()).not.toBeNull();
    });
  });
});
