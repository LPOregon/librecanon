import { assembleSnapshot } from "./snapshot";
import { autoTitle } from "../core/autoTitle";
import { reviewsSuggestions } from "./passageIdeas";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../core/hash";
import { fingerprint } from "../core/members";
import { handleRead } from "./read";
import { addMember, addSet, setDocument } from "./seedD1";
import { openTestDb, type TestDb } from "./testdb";
import { KEY, ORIGIN, writeKit, json } from "./testkit";

let t: TestDb;
let base: string;
const { call, deps, afterRead, archive, restore } = writeKit(() => t.db);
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
const review = (action: "accept" | "dismiss", d = deps(), as = pat) =>
  call(`/api/wording-suggestions/${ID}/review`, { set: SET, action, expectedRev: 1 }, as, d);
const setRole = async (who: string, role: string) =>
  t.db
    .prepare("UPDATE member_roles SET role = ? WHERE fingerprint = ?")
    .bind(role, await fingerprint(who, KEY))
    .run();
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

  it("leaves the answer to the chair when the author is no longer a member or the chair", async () => {
    const proposer = async (as: string) => {
      const read = new Request(`${ORIGIN}/api/passage-ideas?set=${SET}&number=1`, { headers: { "x-email": as } });
      return (await json((await handleRead(read, deps()))!))["proposer"];
    };
    const print = await fingerprint(pat, KEY);
    expect([await proposer(pat), await proposer(lee)]).toEqual(["self", "other"]);
    await setRole(pat, "chair");
    expect(await proposer(lee)).toBe("other");
    for (const to of ["alternate", "nonvoting"]) {
      await setRole(pat, to);
      expect([await proposer(pat), await proposer(lee)]).toEqual([null, null]);
      for (const as of [pat, sam]) expect((await review("accept", deps(), as)).status).toBe(403);
    }
    await t.db.prepare("DELETE FROM member_roles WHERE fingerprint = ?").bind(print).run();
    expect(await proposer(lee)).toBeNull();
    await setRole(sam, "chair");
    // The activity row names the suggester to whoever answers: now the chair.
    const activity = async (as: string) => {
      const read = new Request(`${ORIGIN}/api/passage-ideas/activity?set=${SET}&numbers=1`, { headers: { "x-email": as } });
      return (await json((await handleRead(read, deps()))!))["items"] as unknown[];
    };
    expect(await activity(sam)).toMatchObject([{ author: "Lee Peer" }]);
    expect((await activity(lee))[0]).not.toHaveProperty("author");
    const res = await review("accept", deps(), sam);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await row()).toMatchObject({ applied_rev: 2, reviewed_by: "Sam Member" });
    expect(
      (await t.db.prepare("SELECT editor_name FROM proposal_revisions WHERE proposal_id = 'A' AND rev = 2").first())?.["editor_name"],
    ).toBe("Sam Member");
    // A backup holding the chair's acceptance restores.
    await t.db.prepare("UPDATE members SET admin = 1").run();
    const backup = await archive(sam);
    // Only the acceptance that was reviewed: another editor or time is refused.
    for (const other of [{ reviewed_by: "Pat Member" }, { reviewed_at: "2026-01-01T00:00:00Z" }]) {
      const changed = structuredClone(backup) as { passageSuggestions: object[] };
      Object.assign(changed.passageSuggestions[0]!, other);
      const refused = await restore(changed, sam);
      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain("passageSuggestions[1] has invalid target or revision references");
    }
    const restored = await restore(backup, sam);
    expect(restored.status, await restored.clone().text()).toBe(201);
    expect(await row()).toMatchObject({ applied_rev: 2, reviewed_by: "Sam Member" });
  });

  it("gives the chair no say while the author can answer, or once the author is back", async () => {
    await setRole(sam, "chair");
    expect((await review("accept", deps(), sam)).status).toBe(403);
    await setRole(pat, "nonvoting");
    for (const action of ["accept", "dismiss"] as const) {
      // Back after the check has read the author's role, so only the batch guard can stop the chair.
      const back = deps({ db: afterRead("AS proposer_votes, r.*", () => setRole(pat, "member")) });
      const res = await review(action, back, sam);
      expect(await answer(res)).toEqual([403, "forbidden"]);
      await setRole(pat, "nonvoting");
    }
    const demoted = await review(
      "accept",
      meanwhile(() => setRole(sam, "member")),
      sam,
    );
    expect(await answer(demoted)).toEqual([403, "forbidden"]);
    expect(await row()).toMatchObject({ applied_rev: null, reviewed_by: null });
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
    for (const as of [pat, lee]) expect(await record(as)).toMatchObject({ proposer: null, canDismiss: false, canEdit: false });
    await setRole(sam, "chair");
    expect(await record(sam)).toMatchObject({ proposer: null, canDismiss: true, canEdit: true });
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
    // Nor an amendment, with or without a suggestion behind it, whichever lands first; one already filed settles when asked for again.
    const amend = { set: SET, parent: 1, title: "Fifty", sections: [], changes: [{ doc: "bylaws", baseSha: range.sha, text: PROPOSED.replace("45", "50") }] }; // prettier-ignore
    const key = { filingKey: "72468298-f890-4fd7-9b51-52c97dab8abc", parentRev: 1 };
    expect(await answer(await call("/api/propose", amend, lee))).toEqual([409, "minority-report"]);
    expect(await answer(await offer())).toEqual([409, "minority-report"]);
    await t.db.prepare("DELETE FROM minority_reports").run();
    expect(
      await answer(await call("/api/propose", amend, lee, deps({ db: afterRead("FROM minority_reports WHERE set_id", declare) }))),
    ).toEqual([409, "minority-report"]);
    expect(await amendments()).toBe(0);
    await t.db.prepare("DELETE FROM minority_reports").run();
    expect((await call("/api/propose", { ...amend, ...key }, lee)).status).toBe(201);
    await declare();
    expect((await call("/api/propose", { ...amend, ...key }, lee)).status).toBe(201);
    expect(await amendments()).toBe(1);
  });

  it("files no amendment from a suggestion once a minority report is declared, and settles one filed before", async () => {
    // The report answers another proposal, which has to exist.
    const { id: answered } = await json(
      await call(
        "/api/propose",
        { set: SET, title: "Other", sections: [], changes: [{ doc: "bylaws", baseSha: base, text: BASE.replace("30 days.", "20 days.") }] },
        sam,
      ),
    );
    const declare = () =>
      t.db
        .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES (?, 'A', ?, 'n')")
        .bind(SET, answered)
        .run();
    const raced = await offer(lee, deps({ db: afterRead("FROM minority_reports WHERE set_id", declare) }));
    expect(await answer(raced)).toEqual([409, "minority-report"]);
    expect(await amendments()).toBe(0);
    await t.db.prepare("DELETE FROM minority_reports").run();
    expect((await offer()).status).toBe(201);
    await declare();
    expect((await offer()).status).toBe(201);
    expect(await amendments()).toBe(1);
  });

  it("leaves an idea not yet filed to its author, whatever their role, and lets the chair take back their own suggestion", async () => {
    const at = { proposer_fingerprint: "x", proposer_votes: 0 };
    expect([reviewsSuggestions({ ...at, number: null }, "c", "chair"), reviewsSuggestions({ ...at, number: null }, "x", "nonvoting")]).toEqual([false, true]); // prettier-ignore
    expect([reviewsSuggestions({ ...at, number: 1 }, "c", "chair"), reviewsSuggestions({ ...at, number: 1 }, "x", "nonvoting")]).toEqual([true, false]); // prettier-ignore
    await setRole(pat, "nonvoting");
    await setRole(lee, "chair");
    expect((await review("accept", deps(), lee)).status).toBe(201);
    expect(await row()).toMatchObject({ applied_rev: 2, reviewed_by: "Lee Peer" });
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

it("is not accepted while an amendment to the proposal is under consideration, also when its vote opens after the check", async () => {
  expect((await offer(sam)).status).toBe(201);
  const other = "82468298-f890-4fd7-9b51-52c97dab8acf";
  const body = { set: SET, target: { number: 1 }, suggestionId: other, sourceRev: 1, range, replacement: "Allow 55 days." };
  expect((await call("/api/wording-suggestions", body, lee)).status).toBe(201);
  const accept = (d = deps()) => call(`/api/wording-suggestions/${other}/review`, { set: SET, action: "accept", expectedRev: 1 }, pat, d);
  const open = () => t.db.prepare("UPDATE proposals SET lock_state = 'considering' WHERE parent_id IS NOT NULL").run();
  const raced = await accept(deps({ db: afterRead((sql) => sql.startsWith("WITH RECURSIVE d(id)"), open) }));
  expect([raced.status, await json(raced)]).toEqual([409, { error: "conflict" }]);
  const refused = await accept();
  expect([refused.status, await json(refused)]).toEqual([409, { error: "amendment-pending" }]);
  expect(await t.db.prepare("SELECT current_rev FROM proposals WHERE number = 1").first()).toEqual({ current_rev: 1 });
});

describe("once the chair has only related competing versions since", () => {
  const chair = "chris@example.org";
  const SECOND = "92468298-f890-4fd7-9b51-52c97dab8abc";
  const suggest = () =>
    call(
      "/api/wording-suggestions",
      { set: SET, target: { number: 1 }, suggestionId: SECOND, sourceRev: 1, range, replacement: "Allow 60 days." },
      lee,
    );
  const amend = () =>
    call(
      "/api/propose",
      {
        set: SET,
        parent: 1,
        parentRev: 1,
        filingKey: SECOND,
        title: "Sixty",
        sections: [],
        changes: [{ doc: "bylaws", baseSha: range.sha, text: PROPOSED.replace("45 days.", "60 days.") }],
      },
      lee,
    );
  const sends = [
    ["a suggestion", suggest],
    ["an accept", () => review("accept")],
    ["a decline", () => review("dismiss")],
    ["an offer", () => offer()],
    ["an amendment", amend],
  ] as const;
  const current = async () => (await t.db.prepare("SELECT current_rev FROM proposals WHERE id = 'A'").first())?.["current_rev"];

  beforeEach(async () => {
    await addMember(t.db, { fingerprint: await fingerprint(chair, KEY), name: "Chris Chair", roles: { [SET]: "chair" }, admin: false });
    const other = { set: SET, title: "Other", sections: [], changes: [{ doc: "bylaws", baseSha: base, text: BASE.replace("30", "90") }] };
    expect((await call("/api/propose", other, sam)).status).toBe(201);
    const related = await call("/api/proposal/1/alternatives", { set: SET, expectedRev: 1, alternatives: ["B"] }, chair);
    expect(related.status, await related.clone().text()).toBe(201);
    expect(await current()).toBe(2);
  });

  it("says in the snapshot since which revision the wording reads the same, until an edit", async () => {
    const seen = async () => (await assembleSnapshot(t.db)).sets[0]!.proposals.find((p) => p.id === "A")!;
    expect(await seen()).toMatchObject({ revision: 2, wordingFrom: 1 });
    expect((await review("accept")).status).toBe(201);
    expect((await seen()).revision).toBe(3);
    expect(await seen()).not.toHaveProperty("wordingFrom");
  });

  it.each(sends)("takes %s opened before that", async (_, send) => {
    const res = await send();
    expect(res.status, await res.clone().text()).toBe(201);
  });

  it("writes the accepted wording as the next revision, keeping the competing versions", async () => {
    expect(await json(await review("accept"))).toMatchObject({ revision: 3 });
    expect(await current()).toBe(3);
    const { results } = await t.db
      .prepare("SELECT alternatives_json AS a FROM proposal_revisions WHERE proposal_id = 'A' ORDER BY rev")
      .all();
    expect(results.map((r) => r["a"])).toEqual(["[]", '["B"]', '["B"]']);
  });

  it.each(sends)("still refuses %s once the wording itself has changed", async (_, send) => {
    const changes = [{ doc: "bylaws", baseSha: base, text: BASE.replace("30 days.", "40 days.") }];
    const edited = await call("/api/proposal/1/edit", {
      set: SET,
      title: "Timing",
      sections: [],
      changes,
      alternatives: ["B"],
      expectedRev: 2,
    });
    expect(edited.status, await edited.clone().text()).toBe(201);
    expect((await send()).status).toBe(409);
  });
});

it("writes an automatic title again when an accepted suggestion changes the wording", async () => {
  const titleOf = (text: string) => autoTitle([{ structure: undefined, base: BASE, text }]);
  const changes = [{ doc: "bylaws", baseSha: base, text: PROPOSED }];
  const filed = await call("/api/propose", { set: SET, title: titleOf(PROPOSED), sections: [], changes }, pat);
  expect(filed.status, await filed.clone().text()).toBe(201);
  const id = "00000000-0000-4000-8000-000000000009";
  const body = { set: SET, target: { number: 2 }, suggestionId: id, sourceRev: 1, range, replacement: "Allow 50 days." };
  expect((await call("/api/wording-suggestions", body, lee)).status).toBe(201);
  const res = await call(`/api/wording-suggestions/${id}/review`, { set: SET, action: "accept", expectedRev: 1 }, pat);
  expect(res.status, await res.clone().text()).toBe(201);
  const held = await t.db.prepare("SELECT title FROM proposal_revisions WHERE proposal_id = 'B' AND rev = 2").first();
  expect(held?.["title"]).toBe(titleOf(PROPOSED.replace("45 days.", "50 days.")));
  expect(held?.["title"]).not.toBe(titleOf(PROPOSED));
});

describe("the nesting limit", () => {
  const other = "82468298-f890-4fd7-9b51-52c97dab8acf";
  const suggest = (at: Record<string, unknown>, replacement: string, sourceRev = 1) =>
    call("/api/wording-suggestions", { set: SET, target: { number: 1 }, suggestionId: other, sourceRev, range: at, replacement }, lee);

  it("refuses a replacement that opens more than 32 quotes on a line", async () => {
    expect(await answer(await suggest(range, "> ".repeat(33) + "deep"))).toEqual([400, "bad-request"]);
  });

  it("refuses a fragment that takes the line it lands in past 32", async () => {
    const text = BASE.replace("Allow 30 days.", "> ".repeat(30) + "Allow 45 days.");
    const edited = await call(
      "/api/proposal/1/edit",
      { set: SET, expectedRev: 1, title: "Timing", sections: [], changes: [{ doc: "bylaws", baseSha: base, text }] },
      pat,
    );
    expect(edited.status, await edited.clone().text()).toBe(201);
    const at = { ...range, sha: await sha256Hex(text), startColumn: 0, endColumn: 2 };
    expect(await answer(await suggest(at, "> ".repeat(10), 2))).toEqual([400, "bad-request"]);
    expect((await suggest(at, "> ".repeat(3), 2)).status).toBe(201);
  });
});

describe("a suggestion placed on the wording as it now reads", () => {
  const NOW = "# Bylaws\n\nNew first.\nAllow 45 days.\n\nKeep quorum.\n";
  const editTo = async (text: string) => {
    const body = { set: SET, expectedRev: 1, title: "Timing", sections: [], changes: [{ doc: "bylaws", baseSha: base, text }] };
    const res = await call("/api/proposal/1/edit", body, pat);
    expect(res.status, await res.clone().text()).toBe(201);
  };
  const at = async (text: string, words: string, more: object = {}) => {
    const start = text.split("\n").findIndex((l) => l.includes(words));
    return { docId: "bylaws", sha: await sha256Hex(text), start, end: start + 1, ...more };
  };
  const accept = (reviewedRange: object, expectedRev = 2) =>
    call(`/api/wording-suggestions/${ID}/review`, { set: SET, action: "accept", expectedRev, reviewedRange }, pat);
  const put = async (from: string, to: string, over: object, expectedRev = 2) =>
    call(
      "/api/propose",
      {
        set: SET,
        parent: 1,
        title: "Fifty",
        sections: [],
        changes: [{ doc: "bylaws", baseSha: await sha256Hex(from), text: to }],
        suggestionOffer: { suggestionId: ID, expectedRev, range: over },
      },
      sam,
    );
  const text = async (id: string, rev: number) =>
    JSON.parse(
      (await t.db
        .prepare("SELECT changes_json AS c FROM proposal_revisions WHERE proposal_id = ? AND rev = ?")
        .bind(id, rev)
        .first<{ c: string }>())!.c,
    )[0].text as string;

  it("is offered, with its credit, where its passage is after the text moved", async () => {
    await editTo(NOW);
    const offered = await put(NOW, NOW.replace("45", "50"), await at(NOW, "Allow 45"));
    expect(offered.status, await offered.clone().text()).toBe(201);
    expect(await t.db.prepare("SELECT origin_text FROM proposal_revisions WHERE proposal_id = 'A.a1'").first()).toEqual({
      origin_text: "Suggested by Lee Peer",
    });
  });

  it("is accepted where its passage is after the text moved", async () => {
    await editTo(NOW);
    const accepted = await accept(await at(NOW, "Allow 45"));
    expect(accepted.status, await accepted.clone().text()).toBe(201);
    expect(await text("A", 3)).toBe(NOW.replace("45", "50"));
  });

  it("is accepted where its passage was itself rewritten since", async () => {
    const rewritten = NOW.replace("Allow 45 days.", "The board allows 40 days.");
    await editTo(rewritten);
    expect((await accept(await at(rewritten, "allows 40"))).status).toBe(201);
    expect(await text("A", 3)).toBe(NOW.replace("45", "50"));
  });

  it("is refused at another passage, offered or accepted, and nothing is written", async () => {
    await editTo(NOW);
    const elsewhere = await at(NOW, "Keep quorum");
    const wide = { ...(await at(NOW, "Allow 45")), end: 6 };
    expect(await answer(await put(NOW, NOW.replace("Keep quorum.", "Allow 50 days."), elsewhere))).toEqual([409, "suggestion-elsewhere"]);
    expect(await answer(await put(NOW, "# Bylaws\n\nNew first.\nAllow 50 days.\n", wide))).toEqual([409, "suggestion-elsewhere"]);
    for (const range of [elsewhere, wide]) expect(await answer(await accept(range))).toEqual([409, "suggestion-elsewhere"]);
    expect(await amendments()).toBe(0);
    expect(await row()).toMatchObject({ offered_id: null, applied_rev: null, reviewed_by: null });
  });

  it("is refused at another passage of the very wording it was written on", async () => {
    expect(await answer(await accept(await at(PROPOSED, "# Bylaws"), 1))).toEqual([409, "suggestion-elsewhere"]);
    expect((await accept(range, 1)).status).toBe(201);
  });

  it("follows the wording of the proposal it amends, where the amendment does not change that document itself", async () => {
    await setDocument(t.db, SET, "rules", "# Rules\n\nAlpha.\n");
    const rules = { doc: "rules", baseSha: await sha256Hex("# Rules\n\nAlpha.\n"), text: "# Rules\n\nOmega.\n" };
    expect((await call("/api/propose", { set: SET, parent: 1, title: "Below", sections: [], changes: [rules] }, pat)).status).toBe(201);
    const other = "82468298-f890-4fd7-9b51-52c97dab8acf";
    const made = { set: SET, target: { number: 2 }, suggestionId: other, sourceRev: 1, range, replacement: "Allow 50 days." };
    expect((await call("/api/wording-suggestions", made, lee)).status).toBe(201);
    await editTo(NOW);
    const review = async (words: string) =>
      call(
        `/api/wording-suggestions/${other}/review`,
        { set: SET, action: "accept", expectedRev: 1, reviewedRange: await at(NOW, words) },
        pat,
      );
    expect(await answer(await review("Keep quorum"))).toEqual([409, "suggestion-elsewhere"]);
    const accepted = await review("Allow 45");
    expect(accepted.status, await accepted.clone().text()).toBe(201);
  });
});

describe("the line limit", () => {
  const LONG = "Line.\n".repeat(300);
  const other = "82468298-f890-4fd7-9b51-52c97dab8acf";
  const suggest = (over: Record<string, unknown>) =>
    call("/api/wording-suggestions", { set: SET, target: { number: 1 }, suggestionId: other, sourceRev: 1, range, ...over }, lee);

  it("refuses a suggestion on a proposal behind the adopted text, and says so", async () => {
    await setDocument(t.db, SET, "bylaws", `${BASE}\nAdded since.\n`);
    expect(await answer(await suggest({ replacement: "Allow 60 days." }))).toEqual([409, "target-behind"]);
  });

  it("tells the page so, for what it offers: neither a new suggestion nor an acceptance, on it or on an amendment below", async () => {
    const amend = { set: SET, parent: 1, title: "Fifty", sections: [], changes: [{ doc: "bylaws", baseSha: range.sha, text: PROPOSED.replace("45", "50") }] }; // prettier-ignore
    expect((await call("/api/propose", amend, pat)).status).toBe(201);
    const record = async (number: number) => {
      const read = new Request(`${ORIGIN}/api/passage-ideas?set=${SET}&number=${number}`, { headers: { "x-email": pat } });
      return json((await handleRead(read, deps()))!);
    };
    for (const number of [1, 2]) {
      expect(await record(number)).toMatchObject({ canSuggest: true, canEdit: true });
      expect(await record(number)).not.toHaveProperty("behind");
    }
    const at = { ...range, sha: await sha256Hex(PROPOSED.replace("45", "50")) };
    const below = (suggestionId: string) => suggest({ target: { number: 2 }, suggestionId, range: at, replacement: "Allow 60 days." });
    expect((await below(other)).status).toBe(201);
    await setDocument(t.db, SET, "bylaws", `${BASE}\nAdded since.\n`);
    for (const number of [1, 2]) expect(await record(number)).toMatchObject({ canSuggest: false, behind: true, canDismiss: true });
    expect(await answer(await review("accept", deps(), pat))).toEqual([409, "stale-base"]);
    expect(await answer(await below("92468298-f890-4fd7-9b51-52c97dab8acf"))).toEqual([409, "target-behind"]);
    const accept = { set: SET, expectedRev: 1, action: "accept" };
    expect(await answer(await call(`/api/wording-suggestions/${other}/review`, accept, pat))).toEqual([409, "stale-base"]);
  });

  it("refuses a suggestion, an offer and an acceptance whose wording would pass it", async () => {
    expect(await answer(await suggest({ replacement: LONG.trimEnd() }))).toEqual([413, "too-many-lines"]);
    // Stored before the adopted text was shortened, say.
    await t.db.prepare("UPDATE passage_suggestions SET replacement = ? WHERE suggestion_id = ?").bind(LONG.trimEnd(), ID).run();
    const offered = await call(
      "/api/propose",
      {
        set: SET,
        parent: 1,
        title: "Fifty",
        sections: [],
        changes: [{ doc: "bylaws", baseSha: range.sha, text: PROPOSED.replace("Allow 45 days.\n", LONG) }],
        suggestionOffer: { suggestionId: ID, expectedRev: 1, range },
      },
      lee,
    );
    expect(await answer(offered)).toEqual([413, "too-many-lines"]);
    expect(await answer(await review("accept"))).toEqual([413, "too-many-lines"]);
    expect(await row()).toMatchObject({ applied_rev: null, reviewed_by: null });
  });

  it("accepts a suggestion that brings stored wording back under it", async () => {
    const text = "# Bylaws\n\n" + LONG;
    await t.db.prepare("UPDATE proposal_revisions SET changes_json = json_set(changes_json, '$[0].text', ?)").bind(text).run();
    const whole = { docId: "bylaws", sha: await sha256Hex(text), start: 2, end: 302 };
    const sent = await suggest({ range: whole, replacement: "Allow 50 days." });
    expect(sent.status, await sent.clone().text()).toBe(201);
    const res = await call(`/api/wording-suggestions/${other}/review`, { set: SET, action: "accept", expectedRev: 1 }, pat);
    expect(res.status, await res.clone().text()).toBe(201);
  });
});
