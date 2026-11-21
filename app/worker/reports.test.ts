// POST /api/report-order and POST /api/proposal/<n>/minority-report (SPEC §5, §10, §20; #10): who may set the package order and sign a
// minority report, what a stale read or a lost role does, and that a signature is the caller's own.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../src/core/members";
import { addMember, addProposal } from "./seedD1";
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
${extra}`;
const stored = async (id = "mini") => JSON.parse((await t.db.prepare("SELECT config_json FROM sets WHERE id = ?").bind(id).first<{ config_json: string }>())!.config_json) as Record<string, unknown>;
const version = async () => (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;

beforeEach(async () => {
  await t.reset();
  await addMember(t.db, { fingerprint: await fingerprint(ROOT, KEY), name: "Ruth Root", admin: true });
  for (const id of ["mini", "other"]) expect((await call("/api/admin/import-set", { config: config(id, id === "mini" ? 'report_order: ["2", "1"]\n' : ""), files: { "bylaws.md": "# Bylaws\n\nOne.\n" } }, ROOT)).status).toBe(201);
  await addMember(t.db, { fingerprint: await fingerprint(CHAIR, KEY), name: "Chris Chair", roles: { mini: "chair" } });
  await addMember(t.db, { fingerprint: await fingerprint(OTHER_CHAIR, KEY), name: "Olive Other", roles: { other: "chair" } });
  await addMember(t.db, { fingerprint: await fingerprint(PAT, KEY), name: "Pat Member", roles: { mini: "member" } });
  await addMember(t.db, { fingerprint: await fingerprint(ALT, KEY), name: "Alex Alt", roles: { mini: "alternate" } });
});

describe("report order", () => {
  const order = (body: Record<string, unknown>, as = CHAIR, d = deps()) => call("/api/report-order", { set: "mini", expected: ["2", "1"], order: ["1", "3", "2"], ...body }, as, d);

  it("the chair of the set saves the order, and nothing else in the config changes", async () => {
    const before = await stored();
    const v = await version();
    const res = await order({});
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, config: { report_order: ["1", "3", "2"] }, dataVersion: v + 1 });
    expect(await stored()).toEqual({ ...before, report_order: ["1", "3", "2"] });
    expect(await version()).toBe(v + 1);
  });

  it("an admin may save it too, and a set with no order yet is read as expected null", async () => {
    expect((await order({ set: "other", expected: null, order: ["5"] }, ROOT)).status).toBe(201);
    expect((await stored("other"))["report_order"]).toEqual(["5"]);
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
    expect((await stored())["report_order"]).toEqual(["2", "1"]);
  });

  it("a config that changed between the read and the commit is a conflict (409)", async () => {
    const raced = afterRead("SELECT config_json FROM sets", () => t.db.prepare("UPDATE sets SET config_json = replace(config_json, '\"2027\"', '\"2099\"') WHERE id = 'mini'").run());
    const v = await version();
    expect((await order({}, CHAIR, deps({ db: raced }))).status).toBe(409);
    expect(await version()).toBe(v);
    expect((await stored())["report_order"]).toEqual(["2", "1"]);
  });

  it("a chair removed between the read and the commit is refused (403) and nothing is written", async () => {
    const raced = afterRead("SELECT config_json FROM sets", () => t.db.prepare("DELETE FROM member_roles WHERE set_id = 'mini' AND role = 'chair'").run());
    expect((await order({}, CHAIR, deps({ db: raced }))).status).toBe(403);
    expect((await stored())["report_order"]).toEqual(["2", "1"]);
  });

  it("refuses an order the validator or the shape rejects, and a duplicate id (400)", async () => {
    const before = await stored();
    for (const bad of [["1", "1"], [""], ["a b"], Array.from({ length: 501 }, (_, i) => String(i + 1)), "1,2", [1], null]) expect([(await order({ order: bad })).status, bad]).toEqual([400, bad]);
    for (const extra of [{ expected: "2" }, { expected: [2] }, { statuses: [] }, { cycle: "2028" }]) expect((await order(extra)).status).toBe(400);
    expect((await call("/api/report-order", { set: "mini", order: ["1"] }, CHAIR)).status).toBe(400);
    expect(await stored()).toEqual(before);
  });

  it("a set that does not exist is 404 for an admin", async () => {
    expect((await order({ set: "nope", expected: null }, ROOT)).status).toBe(404);
  });
});

describe("minority report signatures", () => {
  const sign = (body: Record<string, unknown> = {}, as = PAT, n = 1, d = deps()) => call(`/api/proposal/${n}/minority-report`, { set: "mini", action: "sign", ...body }, as, d);
  const signers = async (n = 1) => (await t.db.prepare("SELECT s.name, s.fingerprint FROM minority_signers s JOIN proposals p ON p.set_id = s.set_id AND p.id = s.proposal_id WHERE p.number = ? ORDER BY s.rowid").bind(n).all<{ name: string; fingerprint: string }>()).results;
  const idOf = async (email: string) => (await t.db.prepare("SELECT id FROM members WHERE fingerprint = ?").bind(await fingerprint(email, KEY)).first<{ id: number }>())!.id;
  const TEXT = "# Bylaws\n\nOne.\n";

  beforeEach(async () => {
    await addProposal(t.db, { set: "mini", id: "M", number: 1, changes: { bylaws: "# Bylaws\n\nUno.\n" }, minorityReport: { for: "2", signers: ["Lee Filer"] } });
    await addProposal(t.db, { set: "mini", id: "P", number: 2, changes: { bylaws: TEXT.replace("One.", "Eins.") } });
  });

  it("a member signs for themselves: the signer is the verified caller, named as the roster names them, and no address or fingerprint comes back", async () => {
    const v = await version();
    const res = await sign();
    expect(res.status).toBe(201);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ ok: true, dataVersion: v + 1 });
    for (const leak of [PAT, await fingerprint(PAT, KEY)]) expect(text).not.toContain(leak);
    expect((await signers()).map((r) => [r.name, r.fingerprint])).toEqual([["Pat Member", await fingerprint(PAT, KEY)]]);
    expect((await assembleSnapshot(t.db)).sets.find((x) => x.id === "mini")!.proposals[0]!.minorityReport).toEqual({ for: "2", signers: ["Lee Filer", "Pat Member"] });
  });

  it("a chair may sign too, and there is no way to name someone else: sign takes no id and no name", async () => {
    expect((await sign({}, CHAIR)).status).toBe(201);
    expect((await signers()).map((r) => r.name)).toEqual(["Chris Chair"]);
    for (const extra of [{ id: await idOf(ALT) }, { name: "Someone Else" }, { email: ALT }, { signer: "x" }]) expect([(await sign(extra)).status, extra]).toEqual([400, extra]);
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
    const put = async (email: string) => t.db.prepare("INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, created_at) VALUES ('mini', 'M', ?, 'x', 'n')").bind(await fingerprint(email, KEY)).run();
    await put(ALT);
    expect((await sign({ action: "unsign" }, ALT)).status).toBe(201);
    expect(await signers()).toHaveLength(0);
    await t.db.prepare("UPDATE member_roles SET role = 'nonvoting' WHERE set_id = 'mini' AND fingerprint = ?").bind(await fingerprint(PAT, KEY)).run();
    await put(PAT);
    expect((await sign({ action: "unsign" })).status).toBe(201);
    expect(await signers()).toHaveLength(0);
    await put(OTHER_CHAIR); // a signature of someone with no part in this set stays put
    expect((await sign({ action: "unsign" }, OTHER_CHAIR)).status).toBe(403);
    expect(await signers()).toHaveLength(1);
    expect((await sign({}, ALT)).status).toBe(403); // withdrawing is not signing
  });

  it("a signature outlives its signer's roster entry: it stays in the snapshot, and only the roster id the chair held no longer reaches it (404)", async () => {
    await sign();
    const pat = await idOf(PAT);
    await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(await fingerprint(PAT, KEY)).run();
    await t.db.prepare("DELETE FROM members WHERE fingerprint = ?").bind(await fingerprint(PAT, KEY)).run();
    expect(await signers()).toHaveLength(1);
    expect((await assembleSnapshot(t.db)).sets.find((x) => x.id === "mini")!.proposals[0]!.minorityReport!.signers).toContain("Pat Member");
    expect((await sign({ action: "remove", id: pat }, CHAIR)).status).toBe(404);
    expect((await sign({ action: "unsign" })).status).toBe(403); // not on the list any more
  });

  it("the chair removes a signer by roster id; a member, an alternate and another set's chair may not", async () => {
    await sign();
    const pat = await idOf(PAT);
    for (const as of [PAT, ALT, OTHER_CHAIR, ROOT]) expect([as, (await sign({ action: "remove", id: pat }, as)).status]).toEqual([as, 403]);
    expect(await signers()).toHaveLength(1);
    expect((await sign({ action: "remove", id: pat }, CHAIR)).status).toBe(201);
    expect(await signers()).toHaveLength(0);
    expect((await sign({ action: "remove", id: pat }, CHAIR)).status).toBe(201); // already gone
    expect((await sign({ action: "remove", id: 9999 }, CHAIR)).status).toBe(404); // on no roster
    expect((await sign({ action: "remove" }, CHAIR)).status).toBe(400);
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
    await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":false}')) WHERE id = 'mini'").run();
    const res = await sign({}, CHAIR);
    expect([res.status, await json(res)]).toEqual([409, { error: "not-permitted" }]);
    expect(await signers()).toHaveLength(1);
    expect((await sign({ action: "unsign" })).status).toBe(201);
    expect(await signers()).toHaveLength(0);
  });

  it("the instance's rule applies when the set has none, and the set's own rule wins over it", async () => {
    await t.db.prepare("UPDATE instance_settings SET minority_report_json = '{\"allowed\":false,\"minSigners\":1}'").run();
    expect((await sign()).status).toBe(409);
    await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":true}')) WHERE id = 'mini'").run();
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

  it("refuses a body that is not one of the three actions, names no set, or carries another field (400)", async () => {
    for (const body of [{ action: "file" }, { action: undefined }, { set: undefined }, { set: "No Such" }, { extra: 1 }, { action: "remove", id: "1" }, { action: "remove", id: 0 }]) expect([(await sign(body, CHAIR)).status, body]).toEqual([400, body]);
    expect(await signers()).toHaveLength(0);
  });

  it("a role lost between the read and the commit is a refusal (403), a rule changed in between a conflict (409): nothing is written either way", async () => {
    const lost = afterBatch(t.db, 2, () => t.db.prepare("DELETE FROM member_roles WHERE set_id = 'mini' AND role = 'member'").run());
    expect((await sign({}, PAT, 1, deps({ db: lost }))).status).toBe(403);
    const flipped = afterBatch(t.db, 2, () => t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.minority_report', json('{\"allowed\":false}')) WHERE id = 'mini'").run());
    expect((await sign({}, CHAIR, 1, deps({ db: flipped }))).status).toBe(409);
    expect(await signers()).toHaveLength(0);
  });
});
