import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { handleRead } from "./read";
import { addMember, addSet, setDocument } from "./seedD1";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, ORIGIN, writeKit, json } from "./testkit";

let t: TestDb;
let base: string;
const { call, deps, afterRead } = writeKit(() => t.db);
const SET = "birthday-party";
const BASE = "# Bylaws\n\nAllow 30 days.\n";
const PROPOSED = BASE.replace("30 days.", "45 days.");
const ID = "82468298-f890-4fd7-9b51-52c97dab8abc";
const pat = "pat@example.org";
const lee = "lee@example.org";
const sam = "sam@example.org";
const nina = "nina@example.org";

beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

let range: { docId: string; sha: string; start: number; end: number };

beforeEach(async () => {
  await t.reset();
  await addSet(t.db, SET, {
    statuses: [
      { id: "draft", label: "Draft", default: true, applies_to: ["proposal"] },
      { id: "pending", label: "Pending", default: true, applies_to: ["amendment"] },
    ],
    documents: [{ id: "bylaws", file: "bylaws.md", title: "Bylaws", amendment_rules: [] }],
  });
  base = await setDocument(t.db, SET, "bylaws", BASE);
  for (const [email, name, role] of [
    [pat, "Pat Member", "member"],
    [lee, "Lee Peer", "member"],
    [sam, "Sam Member", "member"],
    [nina, "Nina Nonvoting", "nonvoting"],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { [SET]: role }, admin: false });
  }
  const proposed = await call(
    "/api/propose",
    { set: SET, title: "Timing", sections: [], changes: [{ doc: "bylaws", baseSha: base, text: PROPOSED }] },
    pat,
  );
  expect(proposed.status, await proposed.clone().text()).toBe(201);
  range = { docId: "bylaws", sha: await sha256Hex(PROPOSED), start: 2, end: 3 };
  const suggested = await call(
    "/api/wording-suggestions",
    { set: SET, target: { number: 1 }, suggestionId: ID, sourceRev: 1, range, replacement: "Allow 50 days." },
    lee,
  );
  expect(suggested.status, await suggested.clone().text()).toBe(201);
});

const offer = (as = lee, d = deps()) =>
  call(
    "/api/propose",
    {
      set: SET,
      parent: 1,
      title: "Fifty",
      sections: [],
      changes: [{ doc: "bylaws", baseSha: range.sha, text: PROPOSED.replace("45 days.", "50 days.") }],
      suggestionOffer: { suggestionId: ID, expectedRev: 1, range },
    },
    as,
    d,
  );
const review = (action: "accept" | "dismiss", d = deps()) =>
  call(`/api/wording-suggestions/${ID}/review`, { set: SET, action, expectedRev: 1 }, pat, d);
const withdraw = () => call(`/api/wording-suggestions/${ID}/withdraw`, { set: SET }, lee);
const row = () =>
  t.db.prepare("SELECT offered_id, applied_rev, withdrawn, reviewed_by FROM passage_suggestions WHERE suggestion_id = ?").bind(ID).first();
const amendments = async () => (await t.db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE parent_id IS NOT NULL").first())?.["n"];
const answer = async (res: Response) => [res.status, (await json(res))["error"]];

describe("the amendment that carries a suggestion", () => {
  it("is accepted while the parent is in drafting", async () => {
    const res = await offer();
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await row()).toMatchObject({ offered_id: "A.a1", applied_rev: null });
  });

  it("is accepted for a dismissed suggestion, and a resend answers the same amendment", async () => {
    expect((await review("dismiss")).status).toBe(201);
    const res = await offer();
    expect(res.status, await res.clone().text()).toBe(201);
    // Who declined it stays on the record.
    expect(await row()).toMatchObject({ offered_id: "A.a1", reviewed_by: "Pat Member" });
    expect(await json(await offer())).toMatchObject({ id: "A.a1", revision: 1 });
    expect(await amendments()).toBe(1);
  });

  it.each([
    ["accepted", () => review("accept")],
    ["withdrawn", withdraw],
    ["already offered", () => offer(sam)],
  ])("is refused for one already %s", async (_, settle) => {
    expect((await settle()).status).toBe(201);
    const before = await amendments();
    expect(await answer(await offer())).toEqual([409, "suggestion-reviewed"]);
    expect(await amendments()).toBe(before);
  });

  it("is refused to a non-voting member", async () => {
    expect(await answer(await offer(nina))).toEqual([403, "forbidden"]);
    expect(await amendments()).toBe(0);
  });

  const origin = async () =>
    (await t.db.prepare("SELECT origin_text FROM proposal_revisions WHERE proposal_id = 'A.a1'").first())?.["origin_text"];
  it("credits the suggester when someone else files it", async () => {
    expect((await offer(sam)).status).toBe(201);
    expect(await origin()).toBe("Suggested by Lee Peer");
  });
  it("credits nobody for one's own", async () => {
    expect((await offer()).status).toBe(201);
    expect(await origin()).toBeNull();
  });
  it("stores no name on a redacted instance, and drops the credit if it becomes redacted meanwhile", async () => {
    const redact = () => t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
    const raced = await offer(sam, deps({ db: afterRead("SELECT visibility FROM instance_settings", redact) }));
    // The guard refuses the first try, and the second reads the new visibility.
    expect(raced.status).toBe(201);
    expect(await amendments()).toBe(1);
    expect(await origin()).toBeNull();
  });

  it("leaves nothing to accept once filed", async () => {
    expect((await offer()).status).toBe(201);
    expect(await answer(await review("accept"))).toEqual([409, "suggestion-reviewed"]);
    expect(await row()).toMatchObject({ offered_id: "A.a1", applied_rev: null });
  });

  // Each competing write lands after the pre-check has read the suggestion, so only the batch guard can stop the loser.
  const meanwhile = (action: () => Promise<unknown>) => deps({ db: afterRead("SELECT * FROM passage_suggestions", action) });

  it.each([
    ["an accept", async () => expect((await review("accept")).status).toBe(201)],
    ["a withdrawal", async () => expect((await withdraw()).status).toBe(201)],
    // As agreed wording marks it: used, with the parent's row untouched, so only the suggestion's own guard can refuse.
    [
      "a use of it",
      () =>
        t.db.batch([
          t.db.prepare(
            "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) SELECT set_id, proposal_id, 2, editor_name, 'agree', title, sections_json, blanks_json, alternatives_json, changes_json, created_at FROM proposal_revisions WHERE proposal_id = 'A'",
          ),
          t.db.prepare("UPDATE passage_suggestions SET reviewed_by = 'Pat Member', reviewed_at = 'then', applied_rev = 2"),
        ]),
    ],
  ])("files nothing when %s lands first", async (_, competing) => {
    expect(await answer(await offer(lee, meanwhile(competing)))).toEqual([409, "suggestion-reviewed"]);
    expect(await row()).toMatchObject({ offered_id: null });
    expect(await amendments()).toBe(0);
  });

  it("still files, keeping who declined it, when a decline lands first", async () => {
    const res = await offer(
      lee,
      meanwhile(async () => expect((await review("dismiss")).status).toBe(201)),
    );
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await row()).toMatchObject({ offered_id: "A.a1", reviewed_by: "Pat Member" });
    expect(await amendments()).toBe(1);
  });

  it("says when the author can no longer answer, to everyone and to the author", async () => {
    const proposer = async (as: string) => {
      const read = new Request(`${ORIGIN}/api/passage-ideas?set=${SET}&number=1`, { headers: { "x-email": as } });
      return (await json((await handleRead(read, deps()))!))["proposer"];
    };
    const print = await fingerprint(pat, KEY);
    expect([await proposer(pat), await proposer(lee)]).toEqual(["self", "other"]);
    const role = (to: string) => t.db.prepare("UPDATE member_roles SET role = ? WHERE fingerprint = ?").bind(to, print).run();
    await role("chair");
    expect(await proposer(lee)).toBe("other");
    for (const to of ["alternate", "nonvoting"]) {
      await role(to);
      expect([await proposer(pat), await proposer(lee)]).toEqual(["gone", "gone"]);
      expect((await review("accept")).status).toBe(403);
    }
    await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(print).run();
    expect(await proposer(lee)).toBe("gone");
    expect((await offer(sam)).status).toBe(201);
  });

  it("says the same on a redacted instance, where the author's own rights go with the role", async () => {
    await t.db.prepare("UPDATE instance_settings SET visibility = 'redacted'").run();
    const record = async (as: string) => {
      const read = new Request(`${ORIGIN}/api/passage-ideas?set=${SET}&number=1`, { headers: { "x-email": as } });
      return json((await handleRead(read, deps()))!);
    };
    expect(await record(pat)).toMatchObject({ proposer: "self", canDismiss: true, canEdit: true });
    await t.db
      .prepare("UPDATE member_roles SET role = 'nonvoting' WHERE fingerprint = ?")
      .bind(await fingerprint(pat, KEY))
      .run();
    for (const as of [pat, lee]) expect(await record(as)).toMatchObject({ proposer: "gone", canDismiss: false, canEdit: false });
  });

  it("takes no suggestion on a declared minority report", async () => {
    // The report answers another proposal, which has to exist.
    const other = await call(
      "/api/propose",
      { set: SET, title: "Other", sections: [], changes: [{ doc: "bylaws", baseSha: base, text: BASE.replace("30 days.", "20 days.") }] },
      sam,
    );
    const { id: answered } = await json(other);
    const declare = () =>
      t.db
        .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES (?, 'A', ?, 'n')")
        .bind(SET, answered)
        .run();
    const body = {
      set: SET,
      target: { number: 1 },
      suggestionId: "92468298-f890-4fd7-9b51-52c97dab8abc",
      sourceRev: 1,
      range,
      replacement: "Allow 60 days.",
    };
    // Declared between the check and the commit, where any guard answers `conflict`; then before the check.
    const raced = await call("/api/wording-suggestions", body, lee, meanwhile(declare));
    expect(await answer(raced)).toEqual([409, "conflict"]);
    expect(await t.db.prepare("SELECT 1 FROM passage_suggestions WHERE suggestion_id = ?").bind(body.suggestionId).first()).toBeNull();
    expect(await answer(await call("/api/wording-suggestions", body, lee))).toEqual([409, "minority-report"]);
    // One that got through before the declaration still settles when its lost answer is asked for again.
    await t.db.prepare("DELETE FROM minority_reports").run();
    expect((await call("/api/wording-suggestions", body, lee)).status).toBe(201);
    await declare();
    expect((await call("/api/wording-suggestions", body, lee)).status).toBe(201);
    const read = new Request(`${ORIGIN}/api/passage-ideas?set=${SET}&number=1`, { headers: { "x-email": lee } });
    expect((await json((await handleRead(read, deps()))!))["canSuggest"]).toBe(false);
  });

  it("refuses an accept that the amendment beat", async () => {
    const res = await review(
      "accept",
      meanwhile(async () => expect((await offer()).status).toBe(201)),
    );
    expect(await answer(res)).toEqual([409, "conflict"]);
    expect(await row()).toMatchObject({ offered_id: "A.a1", applied_rev: null });
    expect((await t.db.prepare("SELECT current_rev FROM proposals WHERE id = 'A'").first())?.["current_rev"]).toBe(1);
  });
});
