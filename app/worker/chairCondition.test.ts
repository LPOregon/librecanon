// POST /api/proposal/<n>/condition (SPEC §5): the chair puts the Depends on line of a decided proposal right, and nothing else about it moves.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import { reportMarkdown } from "../core/interim";
import { fingerprint } from "../core/members";
import { handleRead } from "./read";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, ORIGIN, json, writeKit } from "./testkit";
import { handleWrite, type WriteDeps } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
const { call, afterRead, deps } = writeKit(() => t.db);

const SET = "birthday-party";
const PAT = "pat@example.org";
const LEE = "lee@example.org";
const ADVISER = "adviser@example.org";
const CHAIR = "chair@example.org";
const SECOND_CHAIR = "co@example.org";
const ADMIN = "admin@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\nThree.\n";
const UNO = BASE.replace("One.", "Uno.");
const OLD = "Only if #2 passes";
const NEW = "Can pass on its own";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "accepted", label: "Accepted", applies_to: ["amendment"], decided: true, roles: ["chair"] },
];
const on = async (text: string, base: string) => [{ doc: "bylaws", baseSha: await sha(base), text }];
const ok = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(201);
  return json(res);
};
const correct = (over: Record<string, unknown> = {}, as = CHAIR, d?: WriteDeps) =>
  call("/api/proposal/1/condition", { set: SET, expectedRev: 1, condition: NEW, ...over }, as, d);
const refused = async (res: Response) => [res.status, (await json(res))["error"]];
const status = (over: Record<string, unknown>) => call("/api/status", { set: SET, number: 1, expectedRev: 1, ...over }, CHAIR);
const decide = () => status({ event: "status", status: "recommended", consensus: true });
const revisions = async () =>
  (
    await t.db
      .prepare("SELECT * FROM proposal_revisions WHERE set_id = ? AND proposal_id = 'A' ORDER BY rev")
      .bind(SET)
      .all<Record<string, string | null>>()
  ).results;
const lines = async () => (await revisions()).map((r) => r["condition_text"]);
const shown = async () => (await assembleSnapshot(t.db)).sets[0]!.proposals.find((p) => p.id === "A")!;
const sql = (text: string) => t.db.prepare(text).run();
const CHECKED = (text: string) => text.startsWith("SELECT 1 AS ok FROM minority_reports");

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, SET, { cycle: "2027", statuses: STATUSES });
  await setDocument(t.db, SET, "bylaws", BASE);
  for (const [email, name, roles, admin] of [
    [PAT, "Pat Member", { [SET]: "member" }, false],
    [LEE, "Lee Member", { [SET]: "member" }, false],
    [ADVISER, "Ann Adviser", { [SET]: "nonvoting" }, false],
    [CHAIR, "Chris Chair", { [SET]: "chair" }, false],
    [SECOND_CHAIR, "Co Chair", { [SET]: "chair" }, false],
    [ADMIN, "Ada Admin", {}, true],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles, admin });
  const sections = [{ heading: "Why", text: "Because." }];
  await ok(await call("/api/propose", { set: SET, title: "Three terms", sections, condition: OLD, changes: await on(UNO, BASE) }, PAT));
  await ok(await decide());
});

describe("what it writes", () => {
  it("copies the revision with the new line, and the decision stays bound to the wording it was taken on", async () => {
    const before = await shown();
    expect(await ok(await correct())).toMatchObject({ id: "A", number: 1, revision: 2, dataVersion: expect.any(Number) });
    const [first, second] = await revisions();
    expect(second).toEqual({
      ...first,
      rev: 2,
      reason: "condition",
      condition_text: NEW,
      editor_name: "Chris Chair",
      editor_fingerprint: await fingerprint(CHAIR, KEY),
      created_at: expect.any(String),
    });
    const after = await shown();
    expect(after).toMatchObject({ condition: NEW, revision: 2, wordingRevision: 1, wordingFrom: 1, locked: true, status: "recommended" });
    expect(after.statusHistory.map((e) => [e.id, e.boundRev])).toEqual(before.statusHistory.map((e) => [e.id, e.boundRev]));
    expect(after.revisedAt).toBe(before.revisedAt);
    expect(after).not.toHaveProperty("restatedAt");
  });

  it("clears the line when it is sent empty", async () => {
    await ok(await correct({ condition: " \u200b " }));
    expect(await lines()).toEqual([OLD, null]);
    expect(await shown()).not.toHaveProperty("condition");
  });

  it("writes one where there was none", async () => {
    await sql("UPDATE proposal_revisions SET condition_text = NULL");
    await ok(await correct());
    expect(await lines()).toEqual([null, NEW]);
  });

  it("is what the interim report prints from then on", async () => {
    await ok(await correct());
    const snap = await assembleSnapshot(t.db);
    const text = reportMarkdown(snap, snap.sets[0]!, new Date("2026-12-31T00:00:00Z"));
    expect(text).toContain(NEW);
    expect(text).not.toContain(OLD);
  });

  it("is listed among the revisions with the line before it", async () => {
    await ok(await correct());
    await ok(await correct({ expectedRev: 2, condition: "" }));
    const res = (await handleRead(
      new Request(`${ORIGIN}/api/proposal-wording?set=${SET}&number=1&revisions=1`, { headers: { "x-email": PAT } }),
      deps(),
    ))!;
    const text = await res.text();
    expect(res.status, text).toBe(200);
    expect(text).toContain(`"reason":"condition"`);
    expect(text).toContain(`"wasLine":"${OLD}"`);
    expect(text).toContain(`"wasLine":"${NEW}"`);
  });

  it("takes out characters nobody can see, and spaces at the ends", async () => {
    await ok(await correct({ condition: " Can\u200b\u202e\u00a0pass " }));
    expect(await lines()).toEqual([OLD, "Can pass"]);
  });

  it.each([
    ["missing", undefined],
    ["over 200 characters", "x".repeat(201)],
    ["two lines", "Four\nterms"],
    ["two lines by a line separator", "Four\u2028terms"],
    ["not text", 4],
  ])("refuses a line that is %s", async (_, condition) => {
    expect(await refused(await correct({ condition }))).toEqual([400, "bad-request"]);
    expect(await lines()).toEqual([OLD]);
  });
});

describe("who and when", () => {
  it("is for the set's chair alone: not the author, a member, an adviser or an admin", async () => {
    for (const as of [PAT, LEE, ADVISER, ADMIN]) expect(await refused(await correct({}, as))).toEqual([403, "forbidden"]);
    expect(await lines()).toEqual([OLD]);
  });

  it("is refused to nobody signed in, and to another person than the one who began it", async () => {
    const send = async (headers: Record<string, string>, d = deps()) =>
      (await handleWrite(
        new Request(`${ORIGIN}/api/proposal/1/condition`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN, "x-email": SECOND_CHAIR, ...headers },
          body: JSON.stringify({ set: SET, expectedRev: 1, condition: NEW }),
        }),
        d,
      ))!;
    const began = await sha("activity:" + (await fingerprint(CHAIR, KEY)));
    expect(await refused(await send({ "x-librecanon-owner": began }))).toEqual([409, "identity-changed"]);
    expect((await send({}, deps({ verify: async () => new Response(null, { status: 401 }) }))).status).toBe(401);
    expect(await lines()).toEqual([OLD]);
  });

  it("answers 404 for a number the set does not have", async () => {
    expect((await call("/api/proposal/9/condition", { set: SET, expectedRev: 1, condition: NEW }, CHAIR)).status).toBe(404);
  });

  it("is not for an amendment, which depends on its parent already", async () => {
    await addProposal(t.db, { set: SET, id: "A.a1", number: 2, parent: "A", changes: { bylaws: UNO.replace("Two.", "Dos.") } });
    await sql("UPDATE proposals SET lock_state = 'decided', status_id = 'accepted' WHERE id = 'A.a1'");
    const sent = await call("/api/proposal/2/condition", { set: SET, expectedRev: 1, condition: NEW }, CHAIR);
    expect(await refused(sent)).toEqual([400, "bad-request"]);
  });

  const declare = async () => {
    await addProposal(t.db, { set: SET, id: "Z", number: 9, changes: {} });
    await sql(`INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('${SET}', 'A', 'Z', 'n')`);
  };
  const setState = (state: string) => t.db.prepare("UPDATE proposals SET state = ? WHERE id = 'A'").bind(state).run();
  const setLock = (lock: string) => t.db.prepare("UPDATE proposals SET lock_state = ? WHERE id = 'A'").bind(lock).run();
  const meanwhile = [
    ["withdrawn", () => setState("withdrawn"), "closed"],
    ["closed with its cycle", () => setState("cycle-closed"), "closed"],
    ["declared a minority report", declare, "minority-report"],
    ["reopened, so its vote is open", () => setLock("considering"), "vote-open"],
    ["given back to its author undecided", () => setLock("draft"), "not-decided"],
    ["given another line by a second chair", () => correct({ condition: "Another" }, SECOND_CHAIR), "stale-revision"],
  ] as const;

  it.each(meanwhile)("is refused on a proposal %s since it was read", async (_, act, error) => {
    await act();
    const before = await lines();
    expect(await refused(await correct())).toEqual([409, error]);
    expect(await lines()).toEqual(before);
  });

  it.each(meanwhile)("is refused on a proposal %s between the check and the save", async (_, act, error) => {
    expect(await refused(await correct({}, CHAIR, deps({ db: afterRead(CHECKED, async () => void (await act())) })))).toEqual([409, error]);
    expect(await lines()).not.toContain(NEW);
  });

  it("is refused when the chair's role is taken away between the check and the save", async () => {
    const print = await fingerprint(CHAIR, KEY);
    const demote = async () => void (await t.db.prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?").bind(print).run());
    expect(await refused(await correct({}, CHAIR, deps({ db: afterRead(CHECKED, demote) })))).toEqual([403, "forbidden"]);
    expect(await lines()).toEqual([OLD]);
  });

  it("saves one of two sent at once and refuses the other", async () => {
    const both = await Promise.all([correct({ condition: "First" }), correct({ condition: "Second" }, SECOND_CHAIR)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await lines()).toHaveLength(2);
  });

  it("answers the same line sent again after a lost answer with what is stored, writing nothing", async () => {
    const first = await ok(await correct());
    expect(await ok(await correct())).toMatchObject({ revision: 2, dataVersion: first["dataVersion"] });
    await ok(await correct({ expectedRev: 2, condition: "" }));
    expect(await ok(await correct({ expectedRev: 2, condition: "" }))).toMatchObject({ revision: 3 });
    expect(await lines()).toEqual([OLD, NEW, null]);
  });

  it("leaves a reopening sent from the page before it current", async () => {
    await ok(await correct());
    const [event] = (await shown()).statusHistory;
    const body = { set: SET, number: 1, event: "status", reconsidersEventId: Number(event!.id), note: "New figures" };
    await ok(await call("/api/status", body, CHAIR));
  });
});
