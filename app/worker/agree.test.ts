// POST /api/proposal/<n>/agree (SPEC §5 Record as agreed wording): the chair records the wording the committee agreed on as a new revision of the same item.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { autoTitle } from "../core/autoTitle";
import { sha256Hex as sha } from "../core/hash";
import { fingerprint } from "../core/members";
import type { D1 } from "./d1";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { handleRead } from "./read";
import { KEY, ORIGIN, json, writeKit } from "./testkit";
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
const LEE = "lee@example.org";
const CHAIR = "chair@example.org";
const ALT = "alt@example.org";
const ADMIN = "admin@example.org";
const OTHER = "other-chair@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\nThree.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true, roles: ["chair"] },
];
// The check's last read (not the guard of the same name inside the batch, which a wrapped statement cannot join).
const LAST_READ = (sql: string) => sql.startsWith("SELECT COALESCE(MAX(id)");

type C = { doc: string; baseSha: string; text: string };
const change = async (text: string, base: string): Promise<C> => ({ doc: "bylaws", baseSha: await sha(base), text });
const propose = async (text: string, base: string, over: Record<string, unknown> = {}, as = PAT) =>
  call(
    "/api/propose",
    {
      set: "birthday-party",
      title: "Move it",
      sections: [{ heading: "Justification", text: "Because." }],
      changes: [await change(text, base)],
      ...over,
    },
    as,
  );
const consider = (n: number, expectedRev: number, as = CHAIR) =>
  call("/api/status", { set: "birthday-party", number: n, event: "consider", expectedRev }, as);
const agree = (n: number, over: Record<string, unknown> = {}, as = CHAIR, d?: WriteDeps) =>
  call(`/api/proposal/${n}/agree`, { set: "birthday-party", expectedRev: 1, ...over }, as, d);
const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const count = async (table: string) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).n;
const version = async () => (await one<{ v: number }>("SELECT data_version AS v FROM instance_settings")).v;
const prop = (id = "A") =>
  one<Record<string, unknown>>(
    "SELECT number, parent_id, status_id, state, lock_state, current_rev FROM proposals WHERE set_id = 'birthday-party' AND id = ?",
    id,
  );
const rev = (id: string, r: number) =>
  one<Record<string, string>>("SELECT * FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = ? AND rev = ?", id, r);
const lastEvent = () => one<Record<string, unknown>>("SELECT * FROM status_events ORDER BY id DESC LIMIT 1");

const TWO = BASE.replace("One.", "Uno.");
const AGREED = TWO.replace("Two.", "Zwei.");
/** The wording the chair records: the document's whole text, as an edit sends it. */
const wording = async (text = AGREED, base = BASE) => ({ changes: [await change(text, base)] });

const seed = async () => {
  await addSet(t.db, "birthday-party", { cycle: "2027", statuses: STATUSES });
  await addSet(t.db, "other", {
    statuses: [{ id: "discussing", label: "Discussing", applies_to: ["proposal", "amendment"], default: true }],
    documents: [{ id: "rules", file: "rules.md", title: "Rules", amendment_rules: [] }],
  });
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  for (const [email, name, roles, admin] of [
    [PAT, "Pat Member", { "birthday-party": "member" }, false],
    [LEE, "Lee Member", { "birthday-party": "member" }, false],
    [CHAIR, "Chris Chair", { "birthday-party": "chair" }, false],
    [ALT, "Alex Alternate", { "birthday-party": "alternate" }, false],
    [ADMIN, "Ada Admin", {}, true],
    [OTHER, "Other Chair", { other: "chair" }, false],
  ] as const)
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles, admin });
};
/** A by Pat (One. to Uno.), a draft. */
const draft = async () => {
  await seed();
  expect((await propose(TWO, BASE)).status).toBe(201);
};
/** A by Pat, put before the committee on revision 1. */
const pending = async () => {
  await draft();
  expect((await consider(1, 1)).status).toBe(201);
};

const relateOnly = () =>
  t.db.batch([
    t.db.prepare(
      "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, condition_text, origin_text, report_number, changes_json, created_at) SELECT set_id, proposal_id, 2, editor_name, 'relate', title, sections_json, blanks_json, '[]', condition_text, origin_text, report_number, changes_json, created_at FROM proposal_revisions WHERE proposal_id = 'A' AND rev = 1",
    ),
    t.db.prepare("UPDATE proposals SET current_rev = 2 WHERE id = 'A'"),
  ]);
describe("POST /api/proposal/<n>/agree", () => {
  it("appends the agreed wording to an item under consideration, and changes nothing else about the item", async () => {
    await pending();
    const res = await agree(1, { ...(await wording(AGREED, BASE)), note: "Agreed after discussion", date: "2026-11-16" });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await json(res)).toMatchObject({
      ok: true,
      id: "A",
      number: 1,
      revision: 2,
      event: expect.any(Number),
      dataVersion: expect.any(Number),
    });
    expect(await rev("A", 2)).toMatchObject({
      reason: "agree",
      editor_name: "Chris Chair",
      title: "Move it",
      sections_json: (await rev("A", 1))["sections_json"],
    });
    expect(JSON.parse((await rev("A", 2))["changes_json"]!)).toEqual([{ docId: "bylaws", baseSha: await sha(BASE), text: AGREED }]);
    expect(await prop()).toEqual({
      number: 1,
      parent_id: null,
      status_id: "discussing",
      state: "open",
      lock_state: "considering",
      current_rev: 2,
    });
    expect(await count("proposals")).toBe(1);
    expect(await lastEvent()).toMatchObject({
      event_kind: "agree",
      status_id: "discussing",
      from_rev: 1,
      bound_rev: 2,
      recorder_name: "Chris Chair",
      recorded_date: "2026-11-16",
      note: "Agreed after discussion",
      consensus: 0,
      tally_json: null,
    });
    // The wording under consideration is now revision 2, and a decision binds it.
    expect(
      (
        await call(
          "/api/status",
          { set: "birthday-party", number: 1, event: "status", status: "recommended", expectedRev: 2, consensus: true },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    expect(await lastEvent()).toMatchObject({ event_kind: "status", bound_rev: 2, consensus: 1 });
  });

  it("writes an automatic title again from the agreed wording", async () => {
    await seed();
    const titleOf = (text: string) => autoTitle([{ structure: undefined, base: BASE, text }]);
    await propose(TWO, BASE, { title: titleOf(TWO) });
    await consider(1, 1);
    const res = await agree(1, await wording());
    expect(res.status, await res.clone().text()).toBe(201);
    expect(titleOf(AGREED)).not.toBe(titleOf(TWO));
    expect((await rev("A", 2))["title"]).toBe(titleOf(AGREED));
  });

  it("brings a proposal written on a superseded text onto the adopted one, and refuses wording on the old one", async () => {
    await pending();
    const now = BASE.replace("One.", "One, amended.");
    await setDocument(t.db, "birthday-party", "bylaws", now);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.behind).toMatchObject({ result: "conflict" });
    expect(await json(await agree(1, await wording()))).toMatchObject({ error: "stale-base" });
    const text = now.replace("One, amended.", "Uno, amended.");
    const res = await agree(1, await wording(text, now));
    expect(res.status, await res.clone().text()).toBe(201);
    expect(JSON.parse((await rev("A", 2))["changes_json"]!)).toMatchObject([{ docId: "bylaws", baseSha: await sha(now), text }]);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.behind).toBeUndefined();
  });

  it("refuses the same on a decided proposal (409 decided)", async () => {
    await pending();
    const now = BASE.replace("One.", "One, amended.");
    await setDocument(t.db, "birthday-party", "bylaws", now);
    await t.db.prepare("UPDATE proposals SET lock_state = 'decided', status_id = 'recommended' WHERE id = 'A'").run();
    expect(await json(await agree(1, await wording(now.replace("Two.", "Zwei."), now)))).toEqual({ error: "decided" });
  });

  it("stores the title the chair sends with the wording, and leaves the rest as it was", async () => {
    await pending();
    const res = await agree(1, { ...(await wording()), title: "Guests may stay fifteen nights" });
    expect(res.status, await res.clone().text()).toBe(201);
    const [before, after] = [await rev("A", 1), await rev("A", 2)];
    expect(after).toMatchObject({ reason: "agree", title: "Guests may stay fifteen nights", sections_json: before["sections_json"] });
    expect(before["title"]).toBe("Move it");
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]).toMatchObject({ title: "Guests may stay fifteen nights", revision: 2 });
    expect(await lastEvent()).toMatchObject({ event_kind: "agree", from_rev: 1, bound_rev: 2, note: null });
    expect((await agree(1, { ...(await wording(AGREED.replace("Three.", "Drei."))), expectedRev: 2 })).status).toBe(201);
    expect((await rev("A", 3))["title"]).toBe("Guests may stay fifteen nights");
  });

  it("leaves a sent title automatic when it is the one the wording makes: the next wording writes it again", async () => {
    await seed();
    const auto = (text: string) => autoTitle([{ structure: undefined, base: BASE, text }]);
    await propose(TWO, BASE, { title: auto(TWO) });
    expect((await agree(1, { ...(await wording()), title: auto(AGREED) })).status).toBe(201);
    const next = BASE.replace("Three.", "Drei.");
    expect((await agree(1, { ...(await wording(next)), expectedRev: 2 })).status).toBe(201);
    expect((await rev("A", 3))["title"]).toBe(auto(next));
  });

  it("keeps a sent title that is the automatic one of the wording before", async () => {
    await seed();
    const old = autoTitle([{ structure: undefined, base: BASE, text: TWO }]);
    await propose(TWO, BASE, { title: old });
    expect((await agree(1, { ...(await wording()), title: old })).status).toBe(201);
    expect((await rev("A", 2))["title"]).toBe(old);
  });

  it.each([
    ["over the limit", "x".repeat(121)],
    ["empty", "  "],
    ["not text", 7],
    ["null", null],
    ["on two lines", "Guests\nmay stay"],
    ["broken by a line separator", "Guests\u2028may stay"],
    ["holding a hidden character", "Guests\u202Emay stay"],
  ])("refuses a title that is %s (400), writing nothing", async (_, title) => {
    await pending();
    const res = await agree(1, { ...(await wording()), title });
    expect([res.status, await json(res)]).toEqual([400, { error: "bad-request" }]);
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("saves a title typed alone as the chair's change of title, not as agreed wording", async () => {
    await draft();
    const res = await agree(1, { ...(await wording(TWO)), title: "Another title", date: "2026-11-16" });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await rev("A", 2)).toMatchObject({ reason: "title", title: "Another title", changes_json: (await rev("A", 1))["changes_json"] });
    expect(await count("status_events")).toBe(0);
  });

  it("saves no title alone while the vote is open, with a note, or on an older revision", async () => {
    await pending();
    const alone = await wording(TWO);
    expect(await json(await agree(1, { ...alone, title: "Another title" }))).toEqual({ error: "vote-open" });
    expect(await json(await agree(1, { ...alone, title: "Another title", note: "Agreed" }))).toEqual({ error: "text-unchanged" });
    expect(await json(await agree(1, { ...alone, title: "Move it" }))).toEqual({ error: "text-unchanged" });
    expect((await agree(1, await wording())).status).toBe(201);
    const late = await agree(1, { ...(await wording(AGREED.replace("Three.", "Drei."))), title: "Another title" });
    expect([late.status, (await json(late))["error"]]).toEqual([409, "stale-revision"]);
    expect([await count("proposal_revisions"), (await rev("A", 2))["title"]]).toEqual([2, "Move it"]);
  });

  it("keeps a title the chair set after the form was opened, when the form sends back the one it opened with", async () => {
    await draft();
    const set = await call("/api/proposal/1/title", { set: "birthday-party", expectedRev: 1, title: "Set since" }, CHAIR);
    expect(set.status, await set.clone().text()).toBe(201);
    expect(await json(await agree(1, { ...(await wording(TWO)), title: "Move it" }))).toEqual({ error: "text-unchanged" });
    expect((await agree(1, { ...(await wording()), title: "Move it" })).status).toBe(201);
    expect(await rev("A", 3)).toMatchObject({ reason: "agree", title: "Set since" });
  });

  it("saves a title typed alone after competing versions were related, and not after the wording or the title changed", async () => {
    await draft();
    await relateOnly();
    const res = await agree(1, { ...(await wording(TWO)), title: "Another title" });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await rev("A", 3)).toMatchObject({ reason: "title", title: "Another title" });
    expect(await json(await agree(1, { ...(await wording(TWO)), title: "A third title" }))).toMatchObject({ error: "stale-revision" });
  });

  it("drops the blank lines at the end of agreed wording", async () => {
    await pending();
    expect((await agree(1, await wording(AGREED + "\n"))).status).toBe(201);
    expect(JSON.parse((await rev("A", 2))["changes_json"]!)).toMatchObject([{ text: AGREED }]);
  });

  it("refuses agreed wording over the line limit", async () => {
    await pending();
    const over = await agree(1, await wording(AGREED + "Line.\n".repeat(300)));
    expect([over.status, await json(over)]).toEqual([413, { error: "too-many-lines" }]);
  });

  it("refuses to agree wording on a declared minority report", async () => {
    await pending();
    await addProposal(t.db, { set: "birthday-party", id: "Z", number: 9, changes: {} });
    await t.db
      .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'Z', 'n')")
      .run();
    const res = await agree(1, { ...(await wording(AGREED, BASE)), date: "2026-11-16" });
    expect([res.status, (await json(res))["error"]]).toEqual([409, "minority-report"]);
  });

  it("keeps both wordings in the record", async () => {
    await pending();
    expect((await agree(1, await wording())).status).toBe(201);
    const [p] = (await assembleSnapshot(t.db)).sets[0]!.proposals;
    expect(p?.considerationHistory.map((e) => [e.action, e.boundRev, e.fromRev])).toEqual([
      ["begin", 1, undefined],
      ["agree", 2, 1],
    ]);
    expect(p?.considerationHistory[1]?.wording?.boundRev).toBe(2);
    expect(p?.considerationHistory[1]?.fromWording?.boundRev).toBe(1);
  });

  it("works on a draft, which stays a draft: the author's next edit succeeds", async () => {
    await draft();
    expect((await agree(1, await wording())).status).toBe(201);
    expect(await prop()).toMatchObject({ lock_state: "draft", current_rev: 2 });
    const next = await call(
      "/api/proposal/1/edit",
      {
        set: "birthday-party",
        expectedRev: 2,
        title: "Move it",
        sections: [{ heading: "Justification", text: "Because." }],
        changes: [await change(AGREED.replace("Three.", "Drei."), BASE)],
      },
      PAT,
    );
    expect(next.status).toBe(201);
  });

  it("takes the blanks as sent: none sent means none, and a blank typed away does not come back", async () => {
    await pending();
    await t.db
      .prepare('UPDATE proposal_revisions SET blanks_json = \'{"fee":{"label":"Fee","candidates":["$5"]}}\' WHERE proposal_id = \'A\'')
      .run();
    const fee = { fee: { label: "Fee", candidates: ["$9"] } };
    expect((await agree(1, { ...(await wording(AGREED.replace("Zwei.", "[[fee]]"))), blanks: fee })).status).toBe(201);
    expect((await rev("A", 2))["blanks_json"]).toBe('{"fee":{"label":"Fee","candidates":["$9"]}}');
    expect((await agree(1, { ...(await wording(AGREED)), expectedRev: 2 })).status).toBe(201);
    expect((await rev("A", 3))["blanks_json"]).toBe("{}");
    expect((await agree(1, { ...(await wording(AGREED.replace("Three.", "Drei."))), expectedRev: 3, blanks: {} })).status).toBe(400);
  });

  it("carries the title, explanation, alternatives and condition over verbatim, even ones that today's limits would refuse", async () => {
    await pending();
    await t.db
      .prepare('UPDATE proposal_revisions SET title = ?, sections_json = \'[{"heading":"#odd","text":"Old."}]\' WHERE proposal_id = \'A\'')
      .bind("T".repeat(500))
      .run();
    expect((await agree(1, await wording())).status).toBe(201);
    expect(await rev("A", 2)).toMatchObject({ title: "T".repeat(500), sections_json: '[{"heading":"#odd","text":"Old."}]' });
  });

  it("records agreed wording on a pending secondary amendment, on its parent's current text, and leaves the others untouched", async () => {
    await seed();
    const A1 = TWO.replace("Two.", "Zwei.");
    const A2 = A1.replace("Three.", "Drei.");
    expect((await propose(TWO, BASE)).status).toBe(201);
    expect((await propose(A1, TWO, { parent: 1 }, LEE)).status).toBe(201);
    expect((await propose(A2, A1, { parent: 2 }, PAT)).status).toBe(201);
    for (const n of [1, 2, 3]) expect((await consider(n, 1)).status, `consider ${n}`).toBe(201);
    const agreed = A2.replace("Drei.", "Tres.");
    const res = await agree(3, { changes: [await change(agreed, A1)] });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await prop("A.a1.a1")).toMatchObject({
      number: 3,
      parent_id: "A.a1",
      status_id: "pending",
      lock_state: "considering",
      current_rev: 2,
    });
    expect(await prop("A")).toMatchObject({ current_rev: 1, lock_state: "considering" });
    expect(await prop("A.a1")).toMatchObject({ current_rev: 1, lock_state: "considering" });
    expect(await count("proposals")).toBe(3);
    // Written on a stale parent text, it is refused rather than rebased.
    expect(await json(await agree(3, { expectedRev: 2, changes: [await change(agreed.replace("Tres.", "Trois."), TWO)] }))).toEqual({
      error: "stale-base",
    });
  });

  describe("who may record it", () => {
    it.each([
      ["the item's author", PAT],
      ["another member", LEE],
      ["an alternate", ALT],
      ["an admin with no role in the set", ADMIN],
      ["the chair of another set", OTHER],
      ["someone not on the list", "stranger@example.org"],
    ])("refuses %s (403) and writes nothing", async (_, who) => {
      await pending();
      const events = await count("status_events");
      const before = await version();
      const res = await agree(1, await wording(), who);
      expect(res.status).toBe(403);
      expect(await count("proposal_revisions")).toBe(1);
      expect(await count("status_events")).toBe(events);
      expect(await version()).toBe(before);
    });

    it("refuses a chair demoted between the check and the commit (403)", async () => {
      await pending();
      const demoted = afterRead(
        LAST_READ,
        async () =>
          void (await t.db
            .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
            .bind(await fingerprint(CHAIR, KEY))
            .run()),
      );
      expect((await agree(1, await wording(), CHAIR, deps({ db: demoted }))).status).toBe(403);
      expect(await count("proposal_revisions")).toBe(1);
    });
  });

  describe("what it is judged against", () => {
    it("refuses a stale expected revision (409 stale-revision)", async () => {
      await pending();
      expect(await json(await agree(1, { ...(await wording()), expectedRev: 2 }))).toEqual({ error: "stale-revision" });
      expect(await count("proposal_revisions")).toBe(1);
    });

    it("takes a sheet opened before the chair only related alternatives as current (SPEC §5)", async () => {
      await pending();
      await relateOnly();
      expect((await agree(1, { ...(await wording()), expectedRev: 1 })).status).toBe(201);
      expect(await count("proposal_revisions")).toBe(3);
    });

    it("is refused whole when a decision from another session lands after the check, and the check says why (409 decided)", async () => {
      await pending();
      const decided = afterRead(
        LAST_READ,
        async () =>
          void (await call(
            "/api/status",
            { set: "birthday-party", number: 1, event: "status", status: "recommended", expectedRev: 1, consensus: true },
            CHAIR,
          )),
      );
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: decided })))).toEqual({ error: "decided" });
      expect(await count("proposal_revisions")).toBe(1);
      expect(await lastEvent()).toMatchObject({ event_kind: "status", consensus: 1 });
    });

    it("is refused whole when the author edits the draft after the check (409 stale-revision)", async () => {
      await draft();
      const edited = afterRead(
        LAST_READ,
        async () =>
          void (await call(
            "/api/proposal/1/edit",
            {
              set: "birthday-party",
              expectedRev: 1,
              title: "Move it",
              sections: [{ heading: "Justification", text: "Because." }],
              changes: [await change(TWO.replace("Three.", "Drei."), BASE)],
            },
            PAT,
          )),
      );
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: edited })))).toEqual({ error: "stale-revision" });
      expect(await count("proposal_revisions")).toBe(2);
      expect(await count("status_events")).toBe(0);
    });

    it("is refused when another chair's agreement lands after the check (409 stale-revision), writing one revision, not two", async () => {
      await pending();
      const other = afterRead(LAST_READ, async () => void (await agree(1, await wording(AGREED.replace("Three.", "Drei.")))));
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: other })))).toEqual({ error: "stale-revision" });
      expect(await count("proposal_revisions")).toBe(2);
      expect(await count("status_events")).toBe(2);
    });

    it("is refused whole when an amendment to the item is put under consideration after the check (409 amendment-pending)", async () => {
      await pending();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      const raced = afterRead(LAST_READ, async () => void (await consider(2, 1)));
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: raced })))).toEqual({ error: "amendment-pending" });
      expect(await count("proposal_revisions")).toBe(2);
    });

    it("is refused whole when an amendment is adopted (not folded) after the check: only the adopted-amendment guard decides (409 amendment-adopted)", async () => {
      await draft();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      const adopted = afterRead(
        LAST_READ,
        async () =>
          void (await call(
            "/api/status",
            { set: "birthday-party", number: 2, event: "status", status: "adopted", expectedRev: 1, consensus: true },
            CHAIR,
          )),
      );
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: adopted })))).toEqual({ error: "amendment-adopted" });
      expect(await count("proposal_revisions")).toBe(2);
      expect(await prop()).toMatchObject({ current_rev: 1 });
    });

    it("is refused whole when the set's statuses begin enabling fold after the check, so an adopted amendment now has to be folded first", async () => {
      await draft();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      expect(
        (
          await call(
            "/api/status",
            { set: "birthday-party", number: 2, event: "status", status: "adopted", expectedRev: 1, consensus: true },
            CHAIR,
          )
        ).status,
      ).toBe(201);
      const config = async (statuses: unknown) =>
        void (await t.db
          .prepare("UPDATE sets SET config_json = ? WHERE id = 'birthday-party'")
          .bind(JSON.stringify({ cycle: "2027", name: "Renamed", statuses }))
          .run());
      await config(STATUSES.map((x) => (x.id === "adopted" ? { ...x, enables_fold: false } : x)));
      const enabled = afterRead(
        (sql) => sql.startsWith("SELECT config_json FROM sets"),
        () => config(STATUSES),
      );
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: enabled })))).toEqual({ error: "amendment-adopted" });
      expect(await count("proposal_revisions")).toBe(2);
      expect(await prop()).toMatchObject({ current_rev: 1 });
    });

    it("still goes through when only the set's name changes after the check (only its statuses are asserted)", async () => {
      await pending();
      const rename = async () =>
        void (await t.db
          .prepare("UPDATE sets SET config_json = json_set(config_json, '$.name', 'Renamed') WHERE id = 'birthday-party'")
          .run());
      const res = await agree(
        1,
        await wording(),
        CHAIR,
        deps({ db: afterRead((sql) => sql.startsWith("SELECT config_json FROM sets"), rename) }),
      );
      expect(res.status, await res.clone().text()).toBe(201);
    });

    it("is refused whole when the item is released to drafting after the check (409 conflict: the lock it was judged against is gone)", async () => {
      await pending();
      const released = afterRead(
        LAST_READ,
        async () =>
          void (await call(
            "/api/status",
            { set: "birthday-party", number: 1, event: "return_to_drafting", note: "Back to the author" },
            CHAIR,
          )),
      );
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: released })))).toEqual({ error: "conflict" });
      expect(await count("proposal_revisions")).toBe(1);
      expect(await prop()).toMatchObject({ lock_state: "draft", current_rev: 1 });
    });

    it("is refused whole when an amendment is adopted and folded into the item after the check (409 stale-revision)", async () => {
      await draft();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      const folded = afterRead(LAST_READ, async () => {
        expect(
          (
            await call(
              "/api/status",
              { set: "birthday-party", number: 2, event: "status", status: "adopted", expectedRev: 1, consensus: true },
              CHAIR,
            )
          ).status,
        ).toBe(201);
        expect((await call("/api/proposal/2/fold", { set: "birthday-party", expectedRev: 1 }, CHAIR)).status).toBe(201);
      });
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: folded })))).toEqual({ error: "stale-revision" });
      expect(await prop()).toMatchObject({ current_rev: 2 });
      expect(await rev("A", 2)).toMatchObject({ reason: "fold" });
    });

    it("is refused when the adopted text moves on after the check (409 stale-base)", async () => {
      await pending();
      const moved = afterRead(LAST_READ, async () => void (await setDocument(t.db, "birthday-party", "bylaws", BASE + "Four.\n")));
      expect(await json(await agree(1, await wording(), CHAIR, deps({ db: moved })))).toEqual({ error: "stale-base" });
      expect(await count("proposal_revisions")).toBe(1);
    });

    it("answers a duplicate submission with one revision and a plain refusal", async () => {
      await pending();
      const body = await wording();
      expect((await agree(1, body)).status).toBe(201);
      expect(await json(await agree(1, body))).toEqual({ error: "stale-revision" });
      expect(await count("proposal_revisions")).toBe(2);
      expect(await count("status_events")).toBe(2);
    });

    it("rolls the whole write back when a statement of it fails: revision, event, current revision and data version are as they were", async () => {
      await pending();
      const real = t.db;
      let batches = 0;
      // The 1st batch is the sign-in lookup, the 2nd the base read, the 3rd the write itself.
      const broken: D1 = {
        prepare: (sql) => real.prepare(sql),
        batch: (s) => (++batches === 3 ? real.batch([...s, real.prepare("INSERT INTO no_such_table VALUES (1)")]) : real.batch(s)),
      };
      const events = await count("status_events");
      const before = await version();
      expect(
        (await agree(1, { ...(await wording()), suggestionId: "82468298-f890-4fd7-9b51-52c97dab8abe" }, CHAIR, deps({ db: broken })))
          .status,
      ).toBe(404);
      expect(await count("proposal_revisions")).toBe(1);
      expect((await agree(1, await wording(), CHAIR, deps({ db: broken }))).status).toBe(503);
      expect(await count("proposal_revisions")).toBe(1);
      expect(await count("status_events")).toBe(events);
      expect(await prop()).toMatchObject({ current_rev: 1 });
      expect(await version()).toBe(before);
    });
  });

  describe("eligibility", () => {
    it("refuses a decided item (409 decided)", async () => {
      await pending();
      expect(
        (
          await call(
            "/api/status",
            { set: "birthday-party", number: 1, event: "status", status: "recommended", expectedRev: 1, consensus: true },
            CHAIR,
          )
        ).status,
      ).toBe(201);
      expect(await json(await agree(1, await wording()))).toEqual({ error: "decided" });
    });
    it("refuses a withdrawn item (409 closed) and a missing one (404)", async () => {
      await pending();
      await t.db.prepare("UPDATE proposals SET state = 'withdrawn' WHERE id = 'A'").run();
      expect(await json(await agree(1, await wording()))).toEqual({ error: "closed" });
      expect((await agree(9, await wording())).status).toBe(404);
    });
    it("refuses an item while an amendment two levels below is under consideration, the one between a draft (409 amendment-pending)", async () => {
      await pending();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      expect((await propose(TWO.replace("Two.", "Drei."), TWO.replace("Two.", "Zwei."), { parent: 2 }, LEE)).status).toBe(201);
      expect((await consider(3, 1)).status).toBe(201);
      expect(await json(await agree(1, await wording()))).toEqual({ error: "amendment-pending" });
    });
    it("refuses an item while an amendment to it is under consideration (409 amendment-pending)", async () => {
      await pending();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      expect((await consider(2, 1)).status).toBe(201);
      expect(await json(await agree(1, await wording()))).toEqual({ error: "amendment-pending" });
      expect(await count("proposal_revisions")).toBe(2);
    });
    it("refuses an item while an adopted amendment to it waits to be folded (409 amendment-adopted), and writes nothing", async () => {
      await pending();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      expect(
        (
          await call(
            "/api/status",
            { set: "birthday-party", number: 2, event: "status", status: "adopted", expectedRev: 1, consensus: true },
            CHAIR,
          )
        ).status,
      ).toBe(201);
      expect(await json(await agree(1, await wording()))).toEqual({ error: "amendment-adopted" });
      expect(await count("proposal_revisions")).toBe(2);
    });
    it("records the wording already there once the text under it has changed: the committee keeps it over the new one", async () => {
      await pending();
      const adopted = BASE.replace("Two.", "Deux.");
      await setDocument(t.db, "birthday-party", "bylaws", adopted);
      const res = await agree(1, { changes: [await change(TWO, adopted)] });
      expect(res.status, await res.clone().text()).toBe(201);
      expect(await rev("A", 2)).toMatchObject({
        changes_json: JSON.stringify([{ docId: "bylaws", baseSha: await sha(adopted), text: TWO }]),
      });
      expect(await json(await agree(1, { changes: [await change(TWO, adopted)], expectedRev: 2 }))).toEqual({ error: "text-unchanged" });
    });
    it("refuses wording that is the wording already there (409 text-unchanged)", async () => {
      await pending();
      expect(await json(await agree(1, await wording(TWO)))).toEqual({ error: "text-unchanged" });
    });
    it("refuses a document the set does not have (400) and malformed wording (400)", async () => {
      await pending();
      expect((await agree(1, { changes: [{ doc: "ghost", baseSha: await sha(BASE), text: AGREED }] })).status).toBe(400);
      expect((await agree(1, { changes: [] })).status).toBe(400);
      expect((await agree(1, { changes: [{ doc: "bylaws", baseSha: await sha(BASE), text: "" }] })).status).toBe(400);
    });
    it("takes no manner, tally or status of its own (400): none is in the route's keys", async () => {
      await pending();
      for (const extra of [{ tally: { yes: 1, no: 0, abstain: 0 } }, { consensus: true }, { status: "recommended" }]) {
        expect((await agree(1, { ...(await wording()), ...extra })).status).toBe(400);
      }
      expect(await count("proposal_revisions")).toBe(1);
    });
    it("refuses a bad date or note (400)", async () => {
      await pending();
      for (const extra of [{ date: "2026-13-40" }, { date: "1999-01-01" }, { note: "a\nb" }, { note: "" }, { note: "x".repeat(501) }]) {
        const res = await agree(1, { ...(await wording()), ...extra });
        expect(res.status, JSON.stringify(extra)).toBe(400);
        if ("date" in extra) expect(await res.json(), JSON.stringify(extra)).toEqual({ error: "bad-date" });
      }
    });
  });

  describe("with a suggestion", () => {
    const FIRST = "82468298-f890-4fd7-9b51-52c97dab8abc";
    const SECOND = "82468298-f890-4fd7-9b51-52c97dab8abd";
    const suggest = async (id: string, replacement: string, as: string) =>
      call(
        "/api/wording-suggestions",
        {
          set: "birthday-party",
          target: { number: 1 },
          suggestionId: id,
          sourceRev: 1,
          range: { docId: "bylaws", sha: await sha(TWO), start: 3, end: 4 },
          replacement,
        },
        as,
      );
    const suggestions = async () => {
      const res = (await handleRead(
        new Request(`${ORIGIN}/api/passage-ideas?set=birthday-party&number=1`, { headers: { "x-email": CHAIR } }),
        deps(),
      ))!;
      return ((await json(res)) as { suggestions: Array<Record<string, unknown>> }).suggestions;
    };

    it("marks the suggestion recorded and used, leaves another against the same revision open, and keeps it out of every public view", async () => {
      await pending();
      expect((await suggest(FIRST, "Zwei.", LEE)).status).toBe(201);
      expect((await suggest(SECOND, "Dos.", ALT)).status).toBe(201);
      const res = await agree(1, { ...(await wording()), suggestionId: FIRST });
      expect(res.status, await res.clone().text()).toBe(201);
      expect(await one("SELECT reviewed_by, applied_rev, offered_id FROM passage_suggestions WHERE suggestion_id = ?", FIRST)).toEqual({
        reviewed_by: "Chris Chair",
        applied_rev: 2,
        offered_id: null,
      });
      expect(await suggestions()).toMatchObject([
        { suggestionId: FIRST, disposition: "recorded", reviewedBy: "Chris Chair", appliedRev: 2, author: "Lee Member" },
        { suggestionId: SECOND, disposition: "open", sourceRev: 1 },
      ]);
      const [snapshot, events] = [
        JSON.stringify(await assembleSnapshot(t.db)),
        JSON.stringify((await t.db.prepare("SELECT * FROM status_events").all()).results),
      ];
      for (const secret of [FIRST, SECOND, "Lee Member"]) {
        expect(snapshot, secret).not.toContain(secret);
        expect(events, secret).not.toContain(secret);
      }
    });

    it("refuses a suggestion that is missing, another item's, or already reviewed, and writes nothing", async () => {
      await pending();
      expect((await propose(TWO.replace("Two.", "Zwei."), TWO, { parent: 1 }, LEE)).status).toBe(201);
      expect((await suggest(FIRST, "Zwei.", LEE)).status).toBe(201);
      await t.db
        .prepare("UPDATE passage_suggestions SET reviewed_by = 'Pat Member', reviewed_at = 'then' WHERE suggestion_id = ?")
        .bind(FIRST)
        .run();
      expect(await json(await agree(1, { ...(await wording()), suggestionId: FIRST }))).toEqual({ error: "suggestion-reviewed" });
      expect((await agree(1, { ...(await wording()), suggestionId: SECOND })).status).toBe(404);
      // A suggestion that belongs to another item looks the same as none.
      expect(
        (
          await call(
            "/api/wording-suggestions",
            {
              set: "birthday-party",
              target: { number: 2 },
              suggestionId: SECOND,
              sourceRev: 1,
              range: { docId: "bylaws", sha: await sha(TWO.replace("Two.", "Zwei.")), start: 4, end: 5 },
              replacement: "Dos.",
            },
            LEE,
          )
        ).status,
      ).toBe(201);
      expect((await agree(1, { ...(await wording()), suggestionId: SECOND })).status).toBe(404);
      expect((await agree(1, { ...(await wording()), suggestionId: "nope" })).status).toBe(400);
      expect(await count("proposal_revisions")).toBe(2);
    });

    it("refuses a suggestion made on a document the recorded wording does not touch (409 suggestion-wording-changed)", async () => {
      await pending();
      expect((await suggest(FIRST, "Zwei.", LEE)).status).toBe(201);
      await setDocument(t.db, "birthday-party", "rules", "# Rules\n\nR.\n");
      await t.db.prepare("UPDATE passage_suggestions SET doc_id = 'rules' WHERE suggestion_id = ?").bind(FIRST).run();
      expect(await json(await agree(1, { ...(await wording()), suggestionId: FIRST }))).toEqual({ error: "suggestion-wording-changed" });
      expect(await count("proposal_revisions")).toBe(1);
    });

    it("accepts a suggestion written before the chair only related alternatives: the wording it was written on still stands", async () => {
      await draft();
      expect((await suggest(FIRST, "Zwei.", LEE)).status).toBe(201);
      await relateOnly();
      const res = await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 2, action: "accept" }, PAT);
      expect(res.status).toBe(201);
    });

    it("refuses to accept a suggestion on a declared minority report: its signers signed these words", async () => {
      await draft();
      expect((await suggest(FIRST, "Zwei.", LEE)).status).toBe(201);
      await addProposal(t.db, { set: "birthday-party", id: "Z", number: 9, changes: {} });
      await t.db
        .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'Z', 'n')")
        .run();
      const res = await call(`/api/wording-suggestions/${FIRST}/review`, { set: "birthday-party", expectedRev: 1, action: "accept" }, PAT);
      expect([res.status, (await json(res))["error"]]).toEqual([409, "minority-report"]);
      expect(
        (await t.db
          .prepare("SELECT count(*) AS n FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = 'A'")
          .first<{ n: number }>())!.n,
      ).toBe(1);
    });

    it("is refused whole when the suggestion is reviewed by someone else after the check", async () => {
      await pending();
      expect((await suggest(FIRST, "Zwei.", LEE)).status).toBe(201);
      const raced = afterRead(
        LAST_READ,
        async () =>
          void (await t.db
            .prepare("UPDATE passage_suggestions SET reviewed_by = 'Pat Member', reviewed_at = 'then' WHERE suggestion_id = ?")
            .bind(FIRST)
            .run()),
      );
      expect(await json(await agree(1, { ...(await wording()), suggestionId: FIRST }, CHAIR, deps({ db: raced })))).toEqual({
        error: "suggestion-reviewed",
      });
      expect(await count("proposal_revisions")).toBe(1);
    });
  });

  it("is the wording a release names afterward, and both wordings stay in the snapshot", async () => {
    await pending();
    expect((await agree(1, await wording())).status).toBe(201);
    expect(
      (await call("/api/status", { set: "birthday-party", number: 1, event: "return_to_drafting", note: "Back to the author" }, CHAIR))
        .status,
    ).toBe(201);
    expect(await lastEvent()).toMatchObject({ event_kind: "return_to_drafting", bound_rev: 2 });
    expect(await prop()).toMatchObject({ lock_state: "draft", current_rev: 2 });
    const [p] = (await assembleSnapshot(t.db)).sets[0]!.proposals;
    expect(p?.considerationHistory.map((e) => [e.action, e.boundRev])).toEqual([
      ["begin", 1],
      ["agree", 2],
      ["release", 2],
    ]);
    expect(p?.considerationHistory[1]?.fromWording?.edits).not.toBeNull();
    expect(p?.considerationHistory[1]?.wording?.edits).not.toBeNull();
  });
});
