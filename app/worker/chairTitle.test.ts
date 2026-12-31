// POST /api/proposal/<n>/title (SPEC §5): the chair changes the title alone, on a decided proposal too, and nothing else about it moves.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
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
const CHAIR = "chair@example.org";
const SECOND_CHAIR = "co@example.org";
const ADMIN = "admin@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\nThree.\n";
const UNO = BASE.replace("One.", "Uno.");
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
];
const on = async (text: string, base: string) => [{ doc: "bylaws", baseSha: await sha(base), text }];
const ok = async (res: Response) => {
  expect(res.status, await res.clone().text()).toBe(201);
  return json(res);
};
const retitle = (over: Record<string, unknown> = {}, as = CHAIR, d?: WriteDeps) =>
  call("/api/proposal/1/title", { set: SET, expectedRev: 1, title: "Four terms", ...over }, as, d);
const refused = async (res: Response) => [res.status, (await json(res))["error"]];
const edit = async (over: Record<string, unknown> = {}) =>
  call(
    "/api/proposal/1/edit",
    { set: SET, expectedRev: 1, title: "Three terms", sections: [], changes: await on(BASE.replace("One.", "Eins."), BASE), ...over },
    PAT,
  );
const status = (over: Record<string, unknown>) => call("/api/status", { set: SET, number: 1, expectedRev: 1, ...over }, CHAIR);
const decide = () => status({ event: "status", status: "recommended", consensus: true });
const consider = () => status({ event: "consider" });
const revisions = async () =>
  (
    await t.db
      .prepare("SELECT * FROM proposal_revisions WHERE set_id = ? AND proposal_id = 'A' ORDER BY rev")
      .bind(SET)
      .all<Record<string, string>>()
  ).results;
const titles = async () => (await revisions()).map((r) => r["title"]);
const shown = async () => (await assembleSnapshot(t.db)).sets[0]!.proposals.find((p) => p.id === "A")!;
const setState = (state: string) => t.db.prepare("UPDATE proposals SET state = ? WHERE id = 'A'").bind(state).run();
/** The check's last read, so what follows it lands between the check and the save. */
const CHECKED = (sql: string) => sql.startsWith("SELECT 1 AS ok FROM minority_reports");

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, SET, { cycle: "2027", statuses: STATUSES });
  await setDocument(t.db, SET, "bylaws", BASE);
  for (const [email, name, roles, admin] of [
    [PAT, "Pat Member", { [SET]: "member" }, false],
    [LEE, "Lee Member", { [SET]: "member" }, false],
    [CHAIR, "Chris Chair", { [SET]: "chair" }, false],
    [SECOND_CHAIR, "Co Chair", { [SET]: "chair" }, false],
    [ADMIN, "Ada Admin", {}, true],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles, admin });
  const sections = [{ heading: "Why", text: "Because." }];
  await ok(await call("/api/propose", { set: SET, title: "Three terms", sections, changes: await on(UNO, BASE) }, PAT));
});

describe("what it writes", () => {
  it("copies the revision with the new title, under the chair's name", async () => {
    expect(await ok(await retitle())).toMatchObject({ id: "A", number: 1, revision: 2, dataVersion: expect.any(Number) });
    const [first, second] = await revisions();
    expect(second).toEqual({
      ...first,
      rev: 2,
      reason: "title",
      title: "Four terms",
      editor_name: "Chris Chair",
      editor_fingerprint: await fingerprint(CHAIR, KEY),
      created_at: expect.any(String),
    });
    expect(await shown()).toMatchObject({ title: "Four terms", revision: 2, wordingRevision: 1, wordingFrom: 1 });
  });

  it("changes the title of a decided proposal and leaves its decision as it was", async () => {
    await ok(await decide());
    const before = await shown();
    await ok(await retitle());
    const after = await shown();
    expect(after).toMatchObject({ title: "Four terms", locked: true, status: "recommended", wordingRevision: 1 });
    expect(after.statusHistory.map((e) => [e.id, e.boundRev])).toEqual(before.statusHistory.map((e) => [e.id, e.boundRev]));
    expect(after).not.toHaveProperty("restatedAt");
  });

  it("is allowed on wording that passed once: a title is not its wording", async () => {
    await t.db.prepare("UPDATE proposals SET passed_first = 'Convention 2026' WHERE id = 'A'").run();
    await ok(await retitle());
  });

  it("is listed among the revisions", async () => {
    await ok(await retitle());
    const res = (await handleRead(
      new Request(`${ORIGIN}/api/proposal-wording?set=${SET}&number=1&revisions=1`, { headers: { "x-email": PAT } }),
      deps(),
    ))!;
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.text()).toContain('"title"');
  });

  it("takes out characters nobody can see, and spaces at the ends", async () => {
    await ok(await retitle({ title: " Four\u200b\u202e\u00a0terms\u{E0041} " }));
    expect(await titles()).toEqual(["Three terms", "Four terms"]);
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["only characters nobody can see", "\u200b\u202e "],
    ["over 120 characters", "x".repeat(121)],
    ["two lines", "Four\nterms"],
    ["two lines by a line separator", "Four\u2028terms"],
    ["not text", 4],
  ])("refuses a title that is %s", async (_, title) => {
    expect(await refused(await retitle({ title }))).toEqual([400, "bad-request"]);
    expect(await titles()).toEqual(["Three terms"]);
  });
});

describe("who and when", () => {
  it("is for the set's chair alone", async () => {
    for (const as of [PAT, LEE, ADMIN]) expect(await refused(await retitle({}, as))).toEqual([403, "forbidden"]);
    expect(await titles()).toEqual(["Three terms"]);
  });

  it("answers 404 for a number the set does not have", async () => {
    expect((await call("/api/proposal/9/title", { set: SET, expectedRev: 1, title: "T" }, CHAIR)).status).toBe(404);
  });

  const declare = async () => {
    await addProposal(t.db, { set: SET, id: "Z", number: 9, changes: {} });
    await t.db.prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES (?, 'A', 'Z', 'n')").bind(SET).run();
  };
  const meanwhile = [
    ["withdrawn", () => setState("withdrawn"), "closed"],
    ["folded", () => setState("folded"), "closed"],
    ["closed with its cycle", () => setState("cycle-closed"), "closed"],
    ["declared a minority report", declare, "minority-report"],
    ["put to the vote", consider, "vote-open"],
    ["edited by its author", edit, "stale-revision"],
    ["given another title by a second chair", () => retitle({ title: "Five terms" }, SECOND_CHAIR), "stale-revision"],
  ] as const;

  it.each(meanwhile)("is refused on a proposal %s since it was read", async (_, act, error) => {
    await act();
    const before = await titles();
    expect(await refused(await retitle())).toEqual([409, error]);
    expect(await titles()).toEqual(before);
  });

  it.each(meanwhile)("is refused on a proposal %s between the check and the save", async (_, act, error) => {
    expect(await refused(await retitle({}, CHAIR, deps({ db: afterRead(CHECKED, async () => void (await act())) })))).toEqual([409, error]);
    expect(await titles()).not.toContain("Four terms");
  });

  it("is refused when the chair's role is taken away between the check and the save", async () => {
    const demote = async () =>
      void (await t.db
        .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
        .bind(await fingerprint(CHAIR, KEY))
        .run());
    expect(await refused(await retitle({}, CHAIR, deps({ db: afterRead(CHECKED, demote) })))).toEqual([403, "forbidden"]);
    expect(await titles()).toEqual(["Three terms"]);
  });

  it("is refused when another person is signed in than the one who began it, or nobody", async () => {
    const send = async (headers: Record<string, string>, d = deps()) =>
      (await handleWrite(
        new Request(`${ORIGIN}/api/proposal/1/title`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: ORIGIN, "x-email": SECOND_CHAIR, ...headers },
          body: JSON.stringify({ set: SET, expectedRev: 1, title: "Four terms" }),
        }),
        d,
      ))!;
    const began = await sha("activity:" + (await fingerprint(CHAIR, KEY)));
    expect(await refused(await send({ "x-librecanon-owner": began }))).toEqual([409, "identity-changed"]);
    expect((await send({}, deps({ verify: async () => new Response(null, { status: 401 }) }))).status).toBe(401);
    expect(await titles()).toEqual(["Three terms"]);
  });

  it("saves one of two sent at once and refuses the other", async () => {
    const both = await Promise.all([retitle({ title: "Four terms" }), retitle({ title: "Five terms" }, SECOND_CHAIR)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await titles()).toHaveLength(2);
  });

  it("answers the same title sent again with what is stored, writing nothing", async () => {
    const first = await ok(await retitle());
    expect(await ok(await retitle())).toMatchObject({ revision: 2, dataVersion: first["dataVersion"] });
    await ok(await status({ event: "consider", expectedRev: 2 }));
    expect(await ok(await retitle())).toMatchObject({ revision: 2 });
    expect(await titles()).toHaveLength(2);
  });
});

describe("what was open before it stays current", () => {
  const ID = "0f0b6b1e-3b7a-4f43-9d0c-1a2b3c4d5e6f";
  const OTHER = "92468298-f890-4fd7-9b51-52c97dab8abc";
  const suggest = async (suggestionId: string) =>
    call(
      "/api/wording-suggestions",
      {
        set: SET,
        target: { number: 1 },
        suggestionId,
        sourceRev: 1,
        range: { docId: "bylaws", sha: await sha(UNO), start: 3, end: 4 },
        replacement: "Zwei.",
      },
      LEE,
    );
  const review = (action: string) => call(`/api/wording-suggestions/${ID}/review`, { set: SET, expectedRev: 1, action }, PAT);
  const agree = async () =>
    call("/api/proposal/1/agree", { set: SET, expectedRev: 1, changes: await on(UNO.replace("Two.", "Zwei."), BASE) }, CHAIR);
  const amend = async () =>
    call(
      "/api/propose",
      {
        set: SET,
        parent: 1,
        parentRev: 1,
        filingKey: OTHER,
        title: "More",
        sections: [],
        changes: await on(UNO.replace("Two.", "Zwei."), UNO),
      },
      LEE,
    );
  const hold = () => call("/api/proposal/1/hold-over", { set: SET, to: "2026-12-15", note: "Out of time" }, CHAIR);

  it.each([
    ["a decision", decide],
    ["a vote to open", consider],
    ["agreed wording", agree],
    ["a new suggestion", () => suggest(OTHER)],
    ["a suggestion's accept", () => review("accept")],
    ["a suggestion's decline", () => review("dismiss")],
    ["an amendment", amend],
    ["a hold-over", hold],
  ] as const)("takes %s read before the title changed", async (_, send) => {
    await ok(await suggest(ID));
    await ok(await retitle());
    await ok(await send());
  });
});
