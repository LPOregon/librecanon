// POST /api/proposal/<n>/fold (SPEC §5, Fold in): the chair folds an adopted amendment into its parent proposal as a new 'fold' revision, never into adopted text.
import { autoTitle } from "../core/autoTitle";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { sha256Hex as sha } from "../core/hash";
import { handleRead } from "./read";
import { addMember, addSet, setDocument } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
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
const BASE = "# Bylaws\n\nOne.\nTwo.\nThree.\n";
const RULES = "# Rules\n\nAlpha.\nBeta.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, enables_fold: true, roles: ["chair"] },
  { id: "rejected", label: "Rejected", applies_to: ["amendment"], decided: true, roles: ["chair"] },
];

const seed = async () => {
  await addSet(t.db, "birthday-party", { cycle: "2027", statuses: STATUSES });
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  await setDocument(t.db, "birthday-party", "rules", RULES);
  for (const [email, name, role] of [
    [PAT, "Pat Member", "member"],
    [LEE, "Lee Member", "member"],
    [CHAIR, "Chris Chair", "chair"],
    [ALT, "Alex Alternate", "alternate"],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { "birthday-party": role } });
  }
};
type C = { doc: string; baseSha: string; text: string };
const change = async (doc: string, text: string, base: string): Promise<C> => ({ doc, baseSha: await sha(base), text });
const propose = (changes: C[], over: Record<string, unknown> = {}, as = PAT) =>
  call(
    "/api/propose",
    { set: "birthday-party", title: "Move it", sections: [{ heading: "Justification", text: "Because." }], changes, ...over },
    as,
  );
const edit = (n: number, changes: C[], expectedRev = 1) =>
  call(
    `/api/proposal/${n}/edit`,
    { set: "birthday-party", expectedRev, title: "Move it", sections: [{ heading: "Justification", text: "Because." }], changes },
    PAT,
  );
// A decision says how it was decided: these tests are about folding, so each is by consent.
const record = (n: number, over: Record<string, unknown>, as = CHAIR) =>
  call(
    "/api/status",
    {
      set: "birthday-party",
      number: n,
      event: "status",
      ...(over["expectedRev"] !== undefined &&
        !("tally" in over || "roll" in over || "withoutObjection" in over) && { withoutObjection: true }),
      ...over,
    },
    as,
  );
const fold = (n: number, over: Record<string, unknown> = {}, as = CHAIR, d?: WriteDeps) =>
  call(`/api/proposal/${n}/fold`, { set: "birthday-party", expectedRev: 1, ...over }, as, d);
const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const count = async (table: string) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).n;
const rev = (id: string, r: number) =>
  one<Record<string, string>>("SELECT * FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = ? AND rev = ?", id, r);
const changesOf = async (id: string, r: number) =>
  JSON.parse((await rev(id, r))["changes_json"]!) as Array<{ docId: string; baseSha: string; text: string }>;
const prop = (id: string) =>
  one<Record<string, unknown>>(
    "SELECT status_id, state, lock_state, current_rev FROM proposals WHERE set_id = 'birthday-party' AND id = ?",
    id,
  );
const setState = (id: string, col: string, v: string) =>
  t.db.prepare(`UPDATE proposals SET ${col} = ? WHERE set_id = 'birthday-party' AND id = ?`).bind(v, id).run();

const PARENT = BASE.replace("One.", "Uno.");
const CHILD = PARENT.replace("Two.", "Zwei.");
/** A by Pat (One. to Uno.), and A.a1 by Lee on A's text (Two. to Zwei.), adopted by the chair. */
const stack = async (adopt = true) => {
  await seed();
  expect((await propose([await change("bylaws", PARENT, BASE)])).status).toBe(201);
  expect((await propose([await change("bylaws", CHILD, PARENT)], { parent: 1 }, LEE)).status).toBe(201);
  if (adopt) expect((await record(2, { status: "adopted", expectedRev: 1 })).status).toBe(201);
};

describe("POST /api/proposal/<n>/fold", () => {
  it("dates the fold with the day the chair gives, and refuses a date more than a day ahead", async () => {
    await stack();
    const ahead = await fold(2, { date: "2026-11-20" });
    expect(ahead.status).toBe(400);
    expect(await ahead.json()).toEqual({ error: "bad-date" });
    expect((await fold(2, { date: "2026-11-16" })).status).toBe(201);
    expect(await one("SELECT recorded_date FROM status_events WHERE event_kind = 'fold'")).toEqual({ recorded_date: "2026-11-16" });
  });

  it("appends the amendment's wording to its parent as a 'fold' revision, closes the amendment as folded, and never touches adopted text", async () => {
    await stack();
    const adoptedBefore = await one("SELECT sha FROM documents WHERE id = 'bylaws'");
    const before = await rev("A", 1);
    const res = await fold(2);
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, id: "A.a1", number: 2, parent: "A", revision: 2, dataVersion: 5 });
    expect(await changesOf("A", 2)).toEqual([{ docId: "bylaws", baseSha: await sha(BASE), text: CHILD }]); // still written on the adopted text it started from
    expect(await rev("A", 2)).toMatchObject({
      reason: "fold",
      editor_name: "Chris Chair",
      title: "Move it",
      created_at: "2026-11-17T09:00:00Z",
    });
    expect(await rev("A", 1)).toEqual(before);
    expect(await prop("A")).toMatchObject({ current_rev: 2, state: "open", lock_state: "draft" });
    expect(await prop("A.a1")).toMatchObject({ state: "folded", status_id: "adopted", lock_state: "decided" });
    expect(
      await one("SELECT event_kind, status_id, recorder_name, recorded_date, note FROM status_events WHERE event_kind = 'fold'"),
    ).toEqual({
      event_kind: "fold",
      status_id: "adopted",
      recorder_name: "Chris Chair",
      recorded_date: "2026-11-17",
      note: "Folded into A, revision 2",
    });
    expect(await one("SELECT sha FROM documents WHERE id = 'bylaws'")).toEqual(adoptedBefore);
  });

  const titleOf = (text: string) => autoTitle([{ structure: undefined, base: BASE, text }]);
  it.each([
    ["writes an automatic title again from the folded wording", titleOf(PARENT), titleOf(CHILD)],
    ["leaves a typed title alone on a fold", "Move it", "Move it"],
  ])("%s", async (_, filed, folded) => {
    await seed();
    expect((await propose([await change("bylaws", PARENT, BASE)], { title: filed })).status).toBe(201);
    expect((await propose([await change("bylaws", CHILD, PARENT)], { parent: 1 }, LEE)).status).toBe(201);
    expect((await record(2, { status: "adopted", expectedRev: 1 })).status).toBe(201);
    expect((await fold(2)).status).toBe(201);
    expect(titleOf(CHILD)).not.toBe(titleOf(PARENT));
    expect((await rev("A", 2))["title"]).toBe(folded);
  });

  it("refuses (413) a fold whose result passes the line limit, and writes nothing", async () => {
    await seed();
    const long = (word: string, n: number) => `${word}.\n`.repeat(n);
    expect((await propose([await change("bylaws", PARENT, BASE)])).status).toBe(201);
    const below = [PARENT.replace("Two.\n", `Two.\n${long("More", 150)}`), PARENT.replace("Three.\n", `Three.\n${long("Other", 150)}`)];
    for (const text of below) expect((await propose([await change("bylaws", text, PARENT)], { parent: 1 }, LEE)).status).toBe(201);
    for (const n of [2, 3]) expect((await record(n, { status: "adopted", expectedRev: 1 })).status).toBe(201);
    expect((await fold(2)).status).toBe(201);
    const res = await fold(3);
    expect([res.status, await json(res)]).toEqual([413, { error: "too-many-lines" }]);
    expect(await prop("A")).toMatchObject({ current_rev: 2 });
    expect(await prop("A.a2")).toMatchObject({ state: "open" });
  });

  it("keeps the parent's vote open, and the wording it opened on readable", async () => {
    await stack();
    expect((await call("/api/status", { set: "birthday-party", number: 1, event: "consider", expectedRev: 1 }, CHAIR)).status).toBe(201);
    expect((await fold(2)).status).toBe(201);
    expect(await prop("A")).toMatchObject({ current_rev: 2, lock_state: "considering" });
    expect((await one<{ b: number }>("SELECT bound_rev AS b FROM status_events WHERE event_kind = 'consider'")).b).toBe(1);
    expect((await changesOf("A", 1))[0]!.text).toBe(PARENT);
  });

  it("makes the folded wording the one being voted on, for a suggestion and for closing the vote", async () => {
    await stack();
    const vote = (over: Record<string, unknown>) => call("/api/status", { set: "birthday-party", number: 1, ...over }, CHAIR);
    expect((await vote({ event: "consider", expectedRev: 1 })).status).toBe(201);
    expect((await fold(2)).status).toBe(201);
    const url = "https://example.org/api/passage-ideas?set=birthday-party&number=1";
    const seen = (await handleRead(new Request(url, { headers: { "x-email": LEE } }), deps()))!;
    expect(await json(seen)).toMatchObject({
      revision: 2,
      lock: "considering",
      pendingDraft: { changes: [{ text: CHILD }] },
    });
    const suggest = (sourceRev: number, text: string) => {
      const start = text.split("\n").indexOf("Three.");
      return sha(text).then((s) =>
        call(
          "/api/wording-suggestions",
          {
            set: "birthday-party",
            target: { number: 1 },
            suggestionId: `00000000-0000-4000-8000-00000000000${sourceRev}`,
            sourceRev,
            range: { docId: "bylaws", sha: s, start, end: start + 1 },
            replacement: "Third.",
          },
          LEE,
        ),
      );
    };
    expect(await json(await suggest(1, PARENT))).toEqual({ error: "stale-suggestion" });
    expect((await suggest(2, CHILD)).status).toBe(201);
    expect((await vote({ event: "return_to_drafting", note: "Not yet" })).status).toBe(201);
    expect((await one<{ b: number }>("SELECT bound_rev AS b FROM status_events WHERE event_kind = 'return_to_drafting'")).b).toBe(2);
  });

  it("refuses with 409 parent-decided: a decided parent's wording changes only by reconsideration", async () => {
    await stack();
    await setState("A", "lock_state", "decided");
    expect(await json(await fold(2))).toEqual({ error: "parent-decided" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("refuses to fold into a declared minority report: its signers signed these words", async () => {
    await stack();
    await t.db
      .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'A.a1', 'n')")
      .run();
    expect(await json(await fold(2))).toEqual({ error: "minority-report" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("refuses with 409 open-amendments while amendments to the amendment are still open, and goes through once they are settled", async () => {
    await stack();
    const grandchild = CHILD.replace("Three.", "Drei.");
    expect((await propose([await change("bylaws", grandchild, CHILD)], { parent: 2 }, PAT)).status).toBe(201);
    expect(await json(await fold(2))).toEqual({ error: "open-amendments" });
    expect(await count("proposal_revisions")).toBe(3);
    await setState("A.a1.a1", "state", "withdrawn");
    expect((await fold(2)).status).toBe(201);
  });

  it("folds past an amendment decided against, which stays as recorded, and not past an adopted one", async () => {
    await stack();
    await propose([await change("bylaws", CHILD.replace("Three.", "Drei."), CHILD)], { parent: 2 }, PAT);
    await setState("A.a1.a1", "lock_state", "decided");
    await setState("A.a1.a1", "status_id", "adopted");
    expect(await json(await fold(2))).toEqual({ error: "open-amendments" });
    await setState("A.a1.a1", "status_id", "rejected");
    expect((await fold(2)).status).toBe(201);
    expect(await prop("A.a1.a1")).toMatchObject({ state: "open", lock_state: "decided", status_id: "rejected" });
  });

  it("refuses when the set's statuses stop enabling fold between its check and its commit, and lets another settings change through", async () => {
    await stack();
    const config = async (statuses: unknown) =>
      void (await t.db
        .prepare("UPDATE sets SET config_json = ? WHERE id = 'birthday-party'")
        .bind(JSON.stringify({ cycle: "2027", name: "Renamed", statuses }))
        .run());
    const READ = (sql: string) => sql.startsWith("SELECT config_json FROM sets");
    const out = STATUSES.map((x) => (x.id === "adopted" ? { ...x, enables_fold: false } : x));
    const res = await fold(2, {}, CHAIR, deps({ db: afterRead(READ, () => config(out)) }));
    expect(await json(res)).toEqual({ error: "not-adopted" });
    expect(await count("proposal_revisions")).toBe(2);
    expect(await prop("A.a1")).toMatchObject({ state: "open" });
    await config(STATUSES);
    expect((await fold(2, {}, CHAIR, deps({ db: afterRead(READ, () => config(STATUSES)) }))).status).toBe(201);
  });

  it("adds a document the parent did not change, written on that document's adopted text", async () => {
    await seed();
    await propose([await change("bylaws", PARENT, BASE)]);
    const rules = RULES.replace("Alpha.", "Uno.");
    await propose([await change("rules", rules, RULES)], { parent: 1 }, LEE);
    await record(2, { status: "adopted", expectedRev: 1 });
    expect((await fold(2)).status).toBe(201);
    expect(await changesOf("A", 2)).toEqual([
      { docId: "bylaws", baseSha: await sha(BASE), text: PARENT },
      { docId: "rules", baseSha: await sha(RULES), text: rules },
    ]);
  });

  it("folds an amendment written on an older revision of the parent by rebasing it onto the parent's text now", async () => {
    await stack();
    const newer = BASE.replace("Three.", "Drei.").replace("One.", "Eins.");
    expect((await edit(1, [await change("bylaws", newer, BASE)])).status).toBe(201); // the parent moved after the amendment was written
    expect((await fold(2)).status).toBe(201);
    expect(await changesOf("A", 3)).toEqual([{ docId: "bylaws", baseSha: await sha(BASE), text: newer.replace("Two.", "Zwei.") }]);
    expect((await rev("A", 3))["reason"]).toBe("fold");
  });

  it("refuses with 409 fold-conflict, writing nothing, when the parent now overlaps the amendment's change", async () => {
    await stack();
    await edit(1, [await change("bylaws", BASE.replace("One.", "Uno.").replace("Two.", "Zweitens."), BASE)]);
    expect(await json(await fold(2))).toEqual({ error: "fold-conflict" });
    expect(await prop("A.a1")).toMatchObject({ state: "open" });
    expect(await count("proposal_revisions")).toBe(3);
    expect(await count("status_events")).toBe(1);
  });

  it("refuses a root proposal: its base is adopted text, which a fold never changes", async () => {
    await stack();
    const res = await fold(1);
    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({ error: "not-an-amendment" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("refuses an amendment that is not adopted: pending, or decided with a status that does not enable folding", async () => {
    await stack(false);
    expect(await json(await fold(2))).toEqual({ error: "not-adopted" });
    await record(2, { status: "rejected", expectedRev: 1 });
    expect(await json(await fold(2))).toEqual({ error: "not-adopted" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("refuses a stale revision, an amendment already folded, one that is withdrawn, and a closed parent", async () => {
    await stack();
    expect(await json(await fold(2, { expectedRev: 2 }))).toEqual({ error: "stale-revision" });
    await setState("A", "state", "withdrawn");
    expect(await json(await fold(2))).toEqual({ error: "parent-closed" });
    await setState("A", "state", "open");
    await setState("A.a1", "state", "withdrawn");
    expect(await json(await fold(2))).toEqual({ error: "closed" });
    await setState("A.a1", "state", "folded");
    expect(await json(await fold(2))).toEqual({ error: "folded" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("is the chair's alone: not the amendment's author, another member, an alternate, or a chair of another set", async () => {
    await stack();
    await addSet(t.db, "other");
    await addMember(t.db, { fingerprint: await fingerprint("elsewhere@example.org", KEY), name: "E", roles: { other: "chair" } });
    for (const who of [LEE, PAT, ALT, "elsewhere@example.org", "stranger@example.org"]) expect((await fold(2, {}, who)).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(2);
    expect((await fold(9)).status).toBe(404);
    expect((await fold(2, { set: "other" }, "elsewhere@example.org")).status).toBe(404);
  });

  it.each([
    ["no expectedRev", { expectedRev: undefined }],
    ["a zero revision", { expectedRev: 0 }],
    ["a bad set", { set: "BIRTHDAY-PARTY" }],
    ["an unknown field", { into: "B" }],
  ])("refuses %s with 400", async (_l, over) => {
    await stack();
    expect((await fold(2, over as Record<string, unknown>)).status).toBe(400);
    expect(await count("proposal_revisions")).toBe(2);
  });
});

describe("fold races", () => {
  /** The set's configuration is the last read of the check (a wrapped statement cannot go into a batch). */
  const LAST_READ = "SELECT config_json FROM sets";

  it("refuses a chair who was demoted between the check and the commit with 403", async () => {
    await stack();
    const racing = afterRead(
      LAST_READ,
      async () =>
        void (await t.db
          .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
          .bind(await fingerprint(CHAIR, KEY))
          .run()),
    );
    expect((await fold(2, {}, CHAIR, deps({ db: racing }))).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("looks again, and folds onto the newest parent, when the author edited the parent between the check and the commit", async () => {
    await stack();
    const newer = BASE.replace("One.", "Eins.");
    const racing = afterRead(LAST_READ, async () => void (await edit(1, [await change("bylaws", newer, BASE)])));
    expect((await fold(2, {}, CHAIR, deps({ db: racing }))).status).toBe(201);
    expect(await changesOf("A", 3)).toEqual([{ docId: "bylaws", baseSha: await sha(BASE), text: newer.replace("Two.", "Zwei.") }]);
    expect(await count("proposal_revisions")).toBe(4);
  });

  it("refuses when the adoption was reconsidered between the check and the commit", async () => {
    await stack();
    const racing = afterRead(LAST_READ, async () => {
      const e = await one<{ id: number }>("SELECT id FROM status_events WHERE status_id = 'adopted'");
      expect(
        (
          await call(
            "/api/status",
            { set: "birthday-party", number: 2, event: "status", reconsidersEventId: e.id, note: "Motion to reconsider carried" },
            CHAIR,
          )
        ).status,
      ).toBe(201);
    });
    expect(await json(await fold(2, {}, CHAIR, deps({ db: racing })))).toEqual({ error: "not-adopted" });
    expect(await prop("A.a1")).toMatchObject({ state: "open", status_id: "pending" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("refuses when an amendment to the amendment was proposed between the check and the commit", async () => {
    await stack();
    const racing = afterRead(
      LAST_READ,
      async () => void (await propose([await change("bylaws", CHILD.replace("Three.", "Drei."), CHILD)], { parent: 2 }, PAT)),
    );
    expect(await json(await fold(2, {}, CHAIR, deps({ db: racing })))).toEqual({ error: "open-amendments" });
    expect(await prop("A.a1")).toMatchObject({ state: "open" });
  });

  it("refuses when a rejected amendment to the amendment became adopted between the check and the commit", async () => {
    await stack();
    await propose([await change("bylaws", CHILD.replace("Three.", "Drei."), CHILD)], { parent: 2 }, PAT);
    await setState("A.a1.a1", "lock_state", "decided");
    await setState("A.a1.a1", "status_id", "rejected");
    const racing = afterRead(LAST_READ, async () => void (await setState("A.a1.a1", "status_id", "adopted")));
    expect(await json(await fold(2, {}, CHAIR, deps({ db: racing })))).toEqual({ error: "open-amendments" });
    expect(await prop("A.a1")).toMatchObject({ state: "open" });
  });

  it("refuses when the parent was decided between the check and the commit", async () => {
    await stack();
    const racing = afterRead(LAST_READ, async () => void (await setState("A", "lock_state", "decided")));
    expect(await json(await fold(2, {}, CHAIR, deps({ db: racing })))).toEqual({ error: "parent-decided" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("refuses when the parent was withdrawn between the check and the commit", async () => {
    await stack();
    const racing = afterRead(LAST_READ, async () => void (await setState("A", "state", "withdrawn")));
    expect(await json(await fold(2, {}, CHAIR, deps({ db: racing })))).toEqual({ error: "parent-closed" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("folds two amendments at once into one parent without losing either", async () => {
    await seed();
    await propose([await change("bylaws", PARENT, BASE)]);
    await propose([await change("bylaws", CHILD, PARENT)], { parent: 1 }, LEE);
    const second = PARENT.replace("Three.", "Drei.");
    await propose([await change("bylaws", second, PARENT)], { parent: 1 }, LEE);
    await record(2, { status: "adopted", expectedRev: 1 });
    await record(3, { status: "adopted", expectedRev: 1 });
    const results = await Promise.all([fold(2), fold(3)]);
    expect(results.map((r) => r.status)).toEqual([201, 201]);
    expect((await changesOf("A", 3))[0]!.text).toBe(BASE.replace("One.", "Uno.").replace("Two.", "Zwei.").replace("Three.", "Drei."));
    expect(await prop("A")).toMatchObject({ current_rev: 3 });
  });
});
