// POST /api/propose, /api/proposal/<n>/edit and /api/proposal/<n>/withdraw (SPEC §5, §9, §10): one transaction each,
// refused before any write when stale, locked, or not the caller's to do.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import type { D1, D1Statement } from "./d1";
import { sha256Hex } from "../core/hash";
import { heldOver, replacedBy } from "../core/proposalView";
import { addMember, addProposal, addSet, addStatusEvent, setDocument } from "./seedD1";
import { assembleSnapshot } from "./snapshot";
import { openTestDb, type TestDb } from "./testdb";
import { afterBatch } from "./testkit";
import { handleWrite, type WriteDeps } from "./write";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const KEY = "test-fingerprint-key";
const ORIGIN = "https://example.org";
const NOW = "2026-11-17T09:00:00Z";
const PAT = "pat@example.org";
const LEE = "lee@example.org";
const CHAIR = "chair@example.org";
const ALT = "alt@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";
const RULES = "# Rules\n\nAlpha.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true },
];

const deps = (over: Partial<WriteDeps> = {}): WriteDeps => ({
  db: t.db,
  verify: async (r) => ({ email: r.headers.get("x-email") ?? PAT }),
  fingerprint: (email) => fingerprint(email, KEY),
  now: () => NOW,
  ...over,
});
const call = (path: string, body: Record<string, unknown>, as = PAT, d: WriteDeps = deps()) =>
  handleWrite(
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, "x-email": as },
      body: JSON.stringify(body),
    }),
    d,
  ) as Promise<Response>;
const json = async (res: Response) => JSON.parse(await res.text()) as Record<string, unknown>;

/** A D1 that, right after the first read matching `fragment`, runs `action` once: a write landing between a check and its commit. */
const afterRead = (match: string | ((sql: string) => boolean), action: () => Promise<unknown>): D1 => {
  const matches = (sql: string) => (typeof match === "string" ? sql.includes(match) : match(sql));
  let fired = false;
  const wrap = (st: D1Statement, hit: boolean): D1Statement => ({
    bind: (...v) => wrap(st.bind(...v), hit),
    first: async () => {
      const r = await st.first();
      if (hit && !fired) ((fired = true), await action());
      return r as never;
    },
    all: async () => {
      const r = await st.all();
      if (hit && !fired) ((fired = true), await action());
      return r as never;
    },
    run: () => st.run(),
  });
  return { prepare: (sql) => (matches(sql) ? wrap(t.db.prepare(sql), true) : t.db.prepare(sql)), batch: (s) => t.db.batch(s) };
};
/** The last read a withdrawal's check makes (the amendments below it): a write after this lands between the check and the commit. */
// Only the standalone read, not the same text inside a batch statement (a wrapped statement cannot be batched).
const AFTER_CASCADE_READ = (sql: string) =>
  sql.startsWith("WITH RECURSIVE d(id)") && sql.includes("SELECT 1 FROM") && !/INSERT|UPDATE|CASE/.test(sql);
const EDIT_ROW_READ = "r.origin_text";
const removeMember = (email: string) => async () =>
  void (await t.db
    .prepare("DELETE FROM members WHERE fingerprint = ?")
    .bind(await fingerprint(email, KEY))
    .run());

const sha = sha256Hex;
const change = async (doc: string, text: string, base = BASE) => ({ doc, baseSha: await sha(base), text });
const propose = async (over: Record<string, unknown> = {}, as = PAT) =>
  call(
    "/api/propose",
    {
      set: "birthday-party",
      title: "Move it",
      sections: [{ heading: "Justification", text: "Because." }],
      changes: [await change("bylaws", BASE.replace("One.", "Uno."))],
      ...over,
    },
    as,
  );
const edit = async (n: number, over: Record<string, unknown> = {}, as = PAT, d?: WriteDeps) =>
  call(
    `/api/proposal/${n}/edit`,
    {
      set: "birthday-party",
      expectedRev: 1,
      title: "Moved",
      sections: [{ heading: "Justification", text: "Better." }],
      changes: [await change("bylaws", BASE.replace("One.", "Eins."))],
      ...over,
    },
    as,
    d,
  );
const withdraw = (n: number, over: Record<string, unknown> = {}, as = PAT, d = deps()) =>
  call(`/api/proposal/${n}/withdraw`, { set: "birthday-party", expectedRev: 1, action: "withdraw", ...over }, as, d);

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
const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const count = async (table: string) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).n;
const version = async () => (await one<{ v: number }>("SELECT data_version AS v FROM instance_settings")).v;
const lockIt = (id: string, lock: string) =>
  t.db.prepare("UPDATE proposals SET lock_state = ? WHERE set_id = 'birthday-party' AND id = ?").bind(lock, id).run();
const setState = (id: string, state: string) =>
  t.db.prepare("UPDATE proposals SET state = ? WHERE set_id = 'birthday-party' AND id = ?").bind(state, id).run();

describe("keyed filings", () => {
  const filingKey = "11111111-1111-4111-8111-111111111111";

  it("commits once under concurrency and replays the original receipt after edits", async () => {
    await seed();
    const before = await version();
    const responses = await Promise.all([propose({ filingKey }), propose({ filingKey })]);
    expect(responses.map((res) => res.status)).toEqual([201, 201]);
    const [first, second] = await Promise.all(responses.map(json));
    expect(second).toMatchObject({ id: first!.id, number: first!.number, revision: 1 });
    expect(await count("proposals")).toBe(1);
    expect(await version()).toBe(before + 1);
    expect((await edit(Number(first!.number), { title: "New title" })).status).toBe(201);
    expect(await json(await propose({ filingKey }))).toMatchObject({ id: first!.id, number: first!.number, revision: 1 });
    expect(await version()).toBe(before + 2);
    expect(await json(await propose({ filingKey, title: "Other" }))).toMatchObject({ error: "filing-key-used" });
    expect((await propose({ filingKey }, ALT)).status).toBe(403);
    expect((await propose({ filingKey }, LEE)).status).toBe(201);
  });

  it("refuses an amendment after its parent changes only its title", async () => {
    await seed();
    const parent = (await json(await propose()))["number"];
    expect(
      (await edit(Number(parent), { title: "New title", changes: [await change("bylaws", BASE.replace("One.", "Uno."))] })).status,
    ).toBe(201);
    const changes = [await change("bylaws", BASE.replace("One.", "Un."), BASE.replace("One.", "Uno."))];
    const response = await propose({ filingKey, parent, parentRev: 1, changes });
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ error: "stale-revision" });
    expect(await count("proposals")).toBe(1);
    expect((await propose({ filingKey, parent, parentRev: 2, changes })).status).toBe(201);
  });

  it("refuses a keyed amendment when the adopted text moves behind its parent during filing", async () => {
    await seed();
    const parent = (await json(await propose()))["number"];
    const versionBefore = await version();
    const db = afterRead("SELECT id FROM proposals WHERE set_id", () =>
      setDocument(t.db, "birthday-party", "bylaws", BASE.replace("Two.", "New two.")),
    );
    const res = await call(
      "/api/propose",
      {
        set: "birthday-party",
        parent,
        parentRev: 1,
        filingKey,
        title: "Amendment",
        sections: [],
        changes: [await change("bylaws", BASE.replace("One.", "Un."), BASE.replace("One.", "Uno."))],
      },
      PAT,
      deps({ db }),
    );
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: "stale-base" });
    expect(await count("proposals")).toBe(1);
    expect(await version()).toBe(versionBefore);
  });
});

describe("a filing that overlaps a term close", () => {
  it("is not stored open in the old cycle: it looks again and files under the cycle the set is in now", async () => {
    await seed();
    const close = async () =>
      void (await t.db
        .prepare("UPDATE sets SET config_json = ? WHERE id = 'birthday-party'")
        .bind(JSON.stringify({ cycle: "2028", name: "Renamed", statuses: STATUSES }))
        .run());
    const raced = await call(
      "/api/propose",
      {
        set: "birthday-party",
        title: "Move it",
        sections: [{ heading: "Justification", text: "Because." }],
        changes: [await change("bylaws", BASE.replace("One.", "Uno."))],
      },
      PAT,
      deps({ db: afterRead("SELECT config_json FROM sets", close) }),
    );
    expect(raced.status).toBe(201);
    expect((await one<{ cycle: string }>("SELECT cycle FROM proposals")).cycle).toBe("2028");
  });
});

describe("a filing that overlaps a change of default status", () => {
  it("looks again and files under the status the set now starts with", async () => {
    await seed();
    const reorder = async () =>
      void (await t.db
        .prepare("UPDATE sets SET config_json = ? WHERE id = 'birthday-party'")
        .bind(
          JSON.stringify({
            cycle: "2027",
            statuses: [
              { id: "opened", label: "Opened", applies_to: ["proposal"], default: true },
              ...STATUSES.filter((x) => x.id !== "discussing"),
            ],
          }),
        )
        .run());
    const res = await call(
      "/api/propose",
      {
        set: "birthday-party",
        title: "Move it",
        sections: [{ heading: "Justification", text: "Because." }],
        changes: [await change("bylaws", BASE.replace("One.", "Uno."))],
      },
      PAT,
      deps({ db: afterRead("SELECT config_json FROM sets", reorder) }),
    );
    expect(res.status).toBe(201);
    expect((await one<{ status_id: string }>("SELECT status_id FROM proposals")).status_id).toBe("opened");
  });
});

describe("POST /api/propose", () => {
  it("opens a proposal: next working letter and number, default status, attested author, one transaction", async () => {
    await seed();
    const res = await propose({
      alternatives: [],
      condition: "If funded",
      blanks: { Fee: { label: "The fee", candidates: ["$5", "$10"] } },
    });
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, id: "A", number: 1, revision: 1, dataVersion: 2 });
    expect(
      await one("SELECT set_id, id, number, cycle, parent_id, proposer_name, status_id, state, lock_state, current_rev FROM proposals"),
    ).toEqual({
      set_id: "birthday-party",
      id: "A",
      number: 1,
      cycle: "2027",
      parent_id: null,
      proposer_name: "Pat Member",
      status_id: "discussing",
      state: "open",
      lock_state: "draft",
      current_rev: 1,
    });
    const rev = await one<Record<string, string>>("SELECT * FROM proposal_revisions");
    expect(rev).toMatchObject({
      rev: 1,
      reason: "create",
      editor_name: "Pat Member",
      title: "Move it",
      condition_text: "If funded",
      created_at: NOW,
    });
    expect(JSON.parse(rev["changes_json"]!)).toEqual([{ docId: "bylaws", baseSha: await sha(BASE), text: BASE.replace("One.", "Uno.") }]);
    expect(JSON.parse(rev["blanks_json"]!)).toEqual({ Fee: { label: "The fee", candidates: ["$5", "$10"] } });
    expect((await one<{ p: string }>("SELECT proposer_fingerprint AS p FROM proposals")).p).toBe(await fingerprint(PAT, KEY));
  });

  it("numbers and letters each new proposal after the last, and never reuses a withdrawn one", async () => {
    await seed();
    await propose();
    await propose({}, LEE);
    expect((await one<{ ids: string }>("SELECT group_concat(id) AS ids FROM (SELECT id FROM proposals ORDER BY number)")).ids).toBe("A,B");
    await setState("B", "withdrawn");
    expect(await json(await propose())).toMatchObject({ id: "C", number: 3 });
  });

  it("gives parallel proposals distinct letters and numbers", async () => {
    await seed();
    const results = await Promise.all([PAT, LEE, CHAIR, PAT, LEE].map((who) => propose({}, who)));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const rows = (await t.db.prepare("SELECT id, number FROM proposals ORDER BY number").all<{ id: string; number: number }>()).results;
    expect(rows.map((r) => r.id)).toEqual(["A", "B", "C", "D", "E"]);
    expect(rows.map((r) => r.number)).toEqual([1, 2, 3, 4, 5]);
    expect(await count("proposal_revisions")).toBe(5);
  });

  it("takes changes to several documents in one proposal", async () => {
    await seed();
    const res = await propose({
      changes: [await change("bylaws", BASE.replace("One.", "Uno.")), await change("rules", RULES.replace("Alpha.", "Beta."), RULES)],
    });
    expect(res.status).toBe(201);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.edits).toHaveProperty("rules");
  });

  it("refuses with 409, writing nothing, when the adopted text moved since the writer loaded it", async () => {
    await seed();
    await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("Two.", "Zwei."));
    const res = await propose();
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: "stale-base" });
    expect(await count("proposals")).toBe(0);
    expect(await version()).toBe(1);
  });

  it.each([
    ["no changes", { changes: [] }],
    ["missing changes", { changes: undefined }],
    ["a change with no text", { changes: [{ doc: "bylaws", baseSha: "a".repeat(64), text: "" }] }],
    ["a bad sha", { changes: [{ doc: "bylaws", baseSha: "xyz", text: "# T\n" }] }],
    ["a carriage return", { changes: [{ doc: "bylaws", baseSha: "a".repeat(64), text: "# T\r\nOne.\r\n" }] }],
    ["a leading blank line", { changes: [{ doc: "bylaws", baseSha: "a".repeat(64), text: "\n# T\n" }] }],
    ["two blank lines in a row", { changes: [{ doc: "bylaws", baseSha: "a".repeat(64), text: "# T\n\n\nOne.\n" }] }],
    ["no title", { title: "" }],
    ["a multi-line title", { title: "a\nb" }],
    ["a too-long title", { title: "x".repeat(121) }],
    ["a section with a # heading", { sections: [{ heading: "# Hack", text: "x" }] }],
    ["an extra section key", { sections: [{ heading: "H", text: "x", extra: 1 }] }],
    ["a bad blank name", { blanks: { "1bad": { label: "x", candidates: ["a"] } } }],
    ["a blank with no candidates", { blanks: { Fee: { label: "x", candidates: [] } } }],
    ["a bad set name", { set: "BIRTHDAY-PARTY" }],
    ["an unknown field", { proposer: "Someone Else" }],
    ["a non-number parent", { parent: "1" }],
    ["alternatives that are not ids", { alternatives: [5] }],
    ["a text-direction control in the title", { title: "Fee \u202E" }],
    ["a tag character in a section", { sections: [{ heading: "H", text: "x\u{E0067}" }] }],
    ["a text-direction control in a candidate", { blanks: { Fee: { label: "x", candidates: ["$50\u202E05$"] } } }],
    ["half of a surrogate pair in the title", { title: "Fee \uD83D" }],
    ["half of a surrogate pair in the text", { changes: [{ doc: "bylaws", baseSha: "a".repeat(64), text: "# T\n\nOne\uDE00two.\n" }] }],
    ...["\u202E", "\u2066", "\u{E0067}"].map((ch): [string, Record<string, unknown>] => [
      `a text-direction control or tag character U+${ch.codePointAt(0)!.toString(16).toUpperCase()} in the text`,
      { changes: [{ doc: "bylaws", baseSha: "a".repeat(64), text: `# T\n\nOne${ch}two.\n` }] },
    ]),
    ...["\u2028", "\u2029", "\v", "\f", "\u0085", "\u001c"].map((ch): [string, Record<string, unknown>] => [
      `a line-break character U+${ch.charCodeAt(0).toString(16).padStart(4, "0")} in the text`,
      { changes: [{ doc: "bylaws", baseSha: "a".repeat(64), text: `# T\n\nOne${ch}two.\n` }] },
    ]),
  ])("refuses %s with 400, writing nothing", async (_label, over) => {
    await seed();
    expect((await propose(over as Record<string, unknown>)).status).toBe(400);
    expect(await count("proposals")).toBe(0);
  });

  it("takes wording up to twice the adopted lines plus 200, and refuses more", async () => {
    await seed();
    const lines = (n: number) => Array.from({ length: n }, (_, k) => `Line ${k}.`).join("\n") + "\n";
    const most = 2 * (BASE.split("\n").length - 1) + 200;
    const over = await propose({ changes: [await change("bylaws", lines(most + 1))] });
    expect([over.status, await json(over)]).toEqual([413, { error: "too-many-lines" }]);
    expect(await count("proposals")).toBe(0);
    expect((await propose({ changes: [await change("bylaws", lines(most))] })).status).toBe(201);
  });

  it("refuses a document the set does not have, and the same document twice", async () => {
    await seed();
    expect(await json(await propose({ changes: [await change("nope", "# T\n")] }))).toEqual({ error: "unknown-document" });
    const c = await change("bylaws", BASE.replace("One.", "Uno."));
    expect((await propose({ changes: [c, c] })).status).toBe(400);
    expect(await count("proposals")).toBe(0);
  });

  it("lets a member or the chair propose, and refuses an alternate, a stranger and a role in another set", async () => {
    await seed();
    expect((await propose({}, CHAIR)).status).toBe(201);
    expect((await propose({}, LEE)).status).toBe(201);
    expect((await propose({}, ALT)).status).toBe(403);
    await addSet(t.db, "other");
    await addMember(t.db, { fingerprint: await fingerprint("elsewhere@example.org", KEY), name: "E", roles: { other: "chair" } });
    expect((await propose({}, "elsewhere@example.org")).status).toBe(403);
    expect(await count("proposals")).toBe(2);
  });

  it("names alternatives only if they exist in the set", async () => {
    await seed();
    await propose();
    expect((await propose({ alternatives: ["A"] })).status).toBe(201);
    expect(await json(await propose({ alternatives: ["Q"] }))).toEqual({ error: "unknown-alternative" });
    expect(await count("proposals")).toBe(2);
  });

  describe("an amendment", () => {
    const parentText = BASE.replace("One.", "Uno.");
    const amend = async (parent: number, over: Record<string, unknown> = {}, as = LEE) =>
      propose({ parent, changes: [await change("bylaws", parentText.replace("Two.", "Zwei."), parentText)], ...over }, as);

    it("is written on its parent's text, gets the parent's amendment id, and starts at the amendment default status", async () => {
      await seed();
      await propose();
      const res = await amend(1);
      expect(res.status).toBe(201);
      expect(await json(res)).toMatchObject({ id: "A.a1", number: 2 });
      expect(await one("SELECT parent_id, status_id FROM proposals WHERE id = 'A.a1'")).toEqual({ parent_id: "A", status_id: "pending" });
      expect((await amend(1, {}, CHAIR)).status).toBe(201);
      expect(await one<{ id: string }>("SELECT id FROM proposals WHERE number = 3")).toEqual({ id: "A.a2" });
    });

    it("keeps a hyphenated seeded parent whole", async () => {
      await seed();
      await addProposal(t.db, { id: "5-alt", number: 5, changes: { bylaws: parentText } });
      expect(await json(await amend(5))).toMatchObject({ id: "5-alt.a1" });
    });

    it("refuses with 409 a base that is the adopted text when the parent changed the document", async () => {
      await seed();
      await propose();
      const res = await propose({ parent: 1, changes: [await change("bylaws", parentText.replace("Two.", "Zwei."), BASE)] }, LEE);
      expect(res.status).toBe(409);
      expect(await count("proposals")).toBe(1);
    });

    it("may amend a parent that is under formal consideration, but not one that is withdrawn", async () => {
      await seed();
      await propose();
      await lockIt("A", "considering");
      expect((await amend(1)).status).toBe(201);
      await setState("A", "withdrawn");
      expect(await json(await amend(1))).toEqual({ error: "parent-closed" });
    });

    it("refuses to nest amendments without limit", async () => {
      await seed();
      let text = BASE.replace("One.", "Uno.");
      await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: text } });
      let id = "A";
      for (let n = 2; n <= 3; n++) {
        const next = text.replace("Two.", `Two${n}.`);
        await addProposal(t.db, { id: `${id}.a1`, number: n, parent: id, changes: { bylaws: next } });
        id = `${id}.a1`;
        text = next;
      }
      expect(await json(await propose({ parent: 3, changes: [await change("bylaws", text.replace("Two3.", "Z."), text)] }, LEE))).toEqual({
        error: "third-degree",
      });
      expect(await count("proposals")).toBe(3);
    });

    it("answers 404 for a parent that is in another set or does not exist", async () => {
      await seed();
      expect((await amend(7)).status).toBe(404);
    });
  });
});

describe("POST /api/proposal/<n>/edit", () => {
  const made = async () => {
    await seed();
    await propose();
  };

  it("stores no condition once an edit sends none", async () => {
    await made();
    expect((await edit(1, { condition: "Only if #4 passes" })).status).toBe(201);
    expect((await edit(1, { expectedRev: 2 })).status).toBe(201);
    expect(await one("SELECT condition_text FROM proposal_revisions WHERE rev = 3")).toEqual({ condition_text: null });
  });

  it("appends the next revision, keeps the earlier one untouched, and carries forward what an edit does not own", async () => {
    await made();
    await t.db.prepare("UPDATE proposal_revisions SET origin_text = 'From 2024', report_number = '7'").run();
    const before = await one<Record<string, unknown>>("SELECT * FROM proposal_revisions WHERE rev = 1");
    const res = await edit(1, { alternatives: [], condition: "If funded" });
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, id: "A", number: 1, revision: 2, dataVersion: 3 });
    expect(await one("SELECT * FROM proposal_revisions WHERE rev = 1")).toEqual(before);
    expect(
      await one("SELECT rev, reason, editor_name, title, condition_text, origin_text, report_number FROM proposal_revisions WHERE rev = 2"),
    ).toEqual({
      rev: 2,
      reason: "edit",
      editor_name: "Pat Member",
      title: "Moved",
      condition_text: "If funded",
      origin_text: "From 2024",
      report_number: "7",
    });
    expect(await one("SELECT current_rev, status_id, lock_state, state FROM proposals")).toEqual({
      current_rev: 2,
      status_id: "discussing",
      lock_state: "draft",
      state: "open",
    });
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]).toMatchObject({ title: "Moved", revision: 2 });
  });

  it("refuses a stale tab with 409 and changes nothing, so the second writer keeps their draft and the first's work stands", async () => {
    await made();
    expect((await edit(1)).status).toBe(201);
    const res = await edit(1, { title: "Late" });
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ error: "stale-revision" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("lets only one of two parallel edits of the same revision through", async () => {
    await made();
    const results = await Promise.all([edit(1), edit(1, { title: "Other" })]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("refuses with 409 while the wording is under formal consideration or decided, and when the proposal is closed", async () => {
    await made();
    for (const lock of ["considering", "decided"]) {
      await lockIt("A", lock);
      expect(await json(await edit(1)), lock).toEqual({ error: "locked" });
    }
    await lockIt("A", "draft");
    for (const state of ["withdrawn", "cycle-closed", "folded"]) {
      await setState("A", state);
      expect(await json(await edit(1)), state).toEqual({ error: "closed" });
    }
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses an edit of a declared minority report: its signers signed these words", async () => {
    await made();
    await addProposal(t.db, { set: "birthday-party", id: "Z", number: 9, changes: {} });
    await t.db
      .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'Z', 'n')")
      .run();
    const res = await edit(1, {}, PAT);
    expect([res.status, (await json(res))["error"]]).toEqual([409, "minority-report"]);
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("lets only the author edit, and refuses the chair, another member or an alternate", async () => {
    await made();
    expect((await edit(1, {}, LEE)).status).toBe(403);
    expect((await edit(1, {}, ALT)).status).toBe(403);
    expect((await edit(1, {}, CHAIR)).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
    expect((await edit(1, {}, PAT)).status).toBe(201);
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("answers 404 for another set's number or one that does not exist", async () => {
    await made();
    expect((await edit(9)).status).toBe(404);
    await addSet(t.db, "other");
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')")
      .bind(await fingerprint(PAT, KEY))
      .run();
    expect((await edit(1, { set: "other" })).status).toBe(404);
  });

  it("refuses with 409 a base that is no longer the adopted text", async () => {
    await made();
    await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("Two.", "Zwei."));
    expect(await json(await edit(1))).toEqual({ error: "stale-base" });
  });

  describe("with the wording it already has, once the adopted text has moved", () => {
    const MOVED = BASE.replace("Two.", "Zwei.");
    const same = async () => ({ title: "Clearer", changes: [await change("bylaws", BASE.replace("One.", "Uno."))] });
    const move = () => setDocument(t.db, "birthday-party", "bylaws", MOVED);
    const stored = (rev: number, id = "A") =>
      one<{ title: string; sections_json: string; changes_json: string }>(
        "SELECT title, sections_json, changes_json FROM proposal_revisions WHERE proposal_id = ? AND rev = ?",
        id,
        rev,
      );

    it("saves the title and reason, and keeps the stored wording on the text it was written on", async () => {
      await made();
      await move();
      const res = await edit(1, await same());
      expect(res.status, await res.clone().text()).toBe(201);
      const [first, second] = [await stored(1), await stored(2)];
      expect(second).toMatchObject({ title: "Clearer", changes_json: first.changes_json });
      expect(second.sections_json).toContain("Better.");
      expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!).toMatchObject({ wordingRevision: 1, behind: { result: "rebased" } });
    });

    it("saves it too when the text moves between the check and the save", async () => {
      await made();
      const res = await edit(1, await same(), PAT, deps({ db: afterBatch(t.db, 2, move) }));
      expect(res.status, await res.clone().text()).toBe(201);
      expect((await stored(2)).changes_json).toBe((await stored(1)).changes_json);
    });

    it("takes an edit that sends no wording as one that touched none: title and reason saved, the stored wording as it is", async () => {
      await made();
      await move();
      const res = await edit(1, { title: "Clearer", changes: undefined });
      expect(res.status, await res.clone().text()).toBe(201);
      const [first, second] = [await stored(1), await stored(2)];
      expect(second).toMatchObject({ title: "Clearer", changes_json: first.changes_json });
      expect(second.sections_json).toContain("Better.");
      const now = (await assembleSnapshot(t.db)).sets[0]!.proposals[0]!;
      expect(now).toMatchObject({ wordingRevision: 1, behind: { result: "rebased" } });
    });

    it("keeps the blanks of the stored wording when an edit sends neither wording nor blanks", async () => {
      await seed();
      const blanks = { n: { label: "Number", candidates: ["two"] } };
      expect((await propose({ blanks, changes: [await change("bylaws", BASE.replace("One.", "[[n]]."))] })).status).toBe(201);
      expect((await edit(1, { title: "Clearer", changes: undefined, blanks: undefined })).status).toBe(201);
      const [first, second] = [await stored(1), await stored(2)];
      expect(second.changes_json).toBe(first.changes_json);
      expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!).toMatchObject({
        blanks: { n: { candidates: ["two"] } },
        wordingRevision: 1,
      });
    });

    it("saves it while the vote on an amendment is open, and still refuses changed wording", async () => {
      await made();
      const parentText = BASE.replace("One.", "Uno.");
      expect(
        (await propose({ parent: 1, changes: [await change("bylaws", parentText.replace("Two.", "Dos."), parentText)] }, LEE)).status,
      ).toBe(201);
      await move();
      await lockIt("A.a1", "considering");
      const placed = await change("bylaws", MOVED.replace("One.", "Uno."), MOVED);
      expect(await json(await edit(1, { changes: [placed] }))).toEqual({ error: "amendment-pending" });
      expect(await json(await edit(1, { changes: [await change("bylaws", BASE.replace("One.", "Eins."))] }))).toEqual({
        error: "amendment-pending",
      });
      expect(await count("proposal_revisions")).toBe(2);
      expect((await edit(1, { changes: undefined })).status).toBe(201);
    });

    it("does not count wording kept as it is against the line limit, and does count what changed", async () => {
      const long = BASE + "Line.\n".repeat(300);
      await seed();
      await setDocument(t.db, "birthday-party", "bylaws", long);
      expect((await propose({ changes: [await change("bylaws", long.replace("One.", "Uno."), long)] })).status).toBe(201);
      await setDocument(t.db, "birthday-party", "bylaws", BASE);
      expect((await edit(1, { changes: undefined })).status).toBe(201);
      const over = await edit(1, { expectedRev: 2, changes: [await change("bylaws", long.replace("One.", "Eins."))] });
      expect([over.status, await json(over)]).toEqual([413, { error: "too-many-lines" }]);
    });

    it("writes the stored wording, not what else was sent with it", async () => {
      await made();
      const { changes, ...rest } = await same();
      await edit(1, { ...rest, changes: [...changes, await change("rules", RULES, RULES)] });
      expect((await stored(2)).changes_json).toBe((await stored(1)).changes_json);
    });

    it("takes the same words written on the new text as a change, which brings it current", async () => {
      await made();
      const next = BASE.replace("One.", "Un.");
      await setDocument(t.db, "birthday-party", "bylaws", next);
      const res = await edit(1, { changes: [await change("bylaws", BASE.replace("One.", "Uno."), next)] });
      expect(res.status, await res.clone().text()).toBe(201);
      expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.behind).toBeUndefined();
    });

    it("still refuses a document the set does not have", async () => {
      await made();
      await move();
      const { changes, ...rest } = await same();
      const sent = { ...rest, changes: [...changes, await change("ghost", RULES, RULES)] };
      expect(await json(await edit(1, sent))).toEqual({ error: "unknown-document" });
      expect(await count("proposal_revisions")).toBe(1);
    });

    it("still refuses an amendment whose parent is closed, before the check or just after it", async () => {
      await made();
      const parentText = BASE.replace("One.", "Uno.");
      const own = await change("bylaws", parentText.replace("Two.", "Dos."), parentText);
      expect((await propose({ parent: 1, changes: [own] }, LEE)).status).toBe(201);
      await move();
      const close = () => setState("A", "withdrawn");
      const send = (d?: WriteDeps) => edit(2, { changes: [own] }, LEE, d);
      expect(await json(await send(deps({ db: afterBatch(t.db, 2, close) })))).toEqual({ error: "parent-closed" });
      expect(await json(await send())).toEqual({ error: "parent-closed" });
      await setState("A", "open");
      expect((await send()).status).toBe(201);
    });

    it("still refuses it while its vote is open", async () => {
      await made();
      await move();
      await lockIt("A", "considering");
      expect(await json(await edit(1, await same()))).toEqual({ error: "locked" });
      expect(await count("proposal_revisions")).toBe(1);
    });
  });

  it("drops the blank lines at the end of wording proposed or edited, unless the text it is written on ends in one", async () => {
    await seed();
    const text = async (rev: number, id = "A") =>
      (
        JSON.parse(
          (await one<{ c: string }>("SELECT changes_json AS c FROM proposal_revisions WHERE proposal_id = ? AND rev = ?", id, rev)).c,
        ) as Array<{ text: string }>
      )[0]!.text;
    const uno = BASE.replace("One.", "Uno.");
    expect((await propose({ changes: [await change("bylaws", uno + "\n")] })).status).toBe(201);
    expect(await text(1)).toBe(uno);
    await edit(1, { changes: [await change("bylaws", BASE + "Three.\n  \n")] });
    expect(await text(2)).toBe(BASE + "Three.\n");
    const blank = BASE + "\n";
    await setDocument(t.db, "birthday-party", "bylaws", blank);
    expect((await propose({ changes: [await change("bylaws", uno + "\n", blank)] })).status).toBe(201);
    expect(await text(1, "B")).toBe(uno + "\n");
  });

  it("saves a proposal that was behind, written on the new base, which brings it current", async () => {
    await made();
    const next = BASE.replace("Two.", "Zwei.");
    await setDocument(t.db, "birthday-party", "bylaws", next);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.behind?.result).toBe("rebased");
    const res = await edit(1, { changes: [await change("bylaws", next.replace("One.", "Eins."), next)] });
    expect(res.status).toBe(201);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]!.behind).toBeUndefined();
  });

  it("edits an amendment on its parent's current text", async () => {
    await made();
    const parentText = BASE.replace("One.", "Uno.");
    await propose({ parent: 1, changes: [await change("bylaws", parentText.replace("Two.", "Zwei."), parentText)] }, LEE);
    const res = await edit(2, { changes: [await change("bylaws", parentText.replace("Two.", "Zwo."), parentText)] }, LEE);
    expect(res.status).toBe(201);
    expect(await one("SELECT current_rev FROM proposals WHERE id = 'A.a1'")).toEqual({ current_rev: 2 });
  });

  it("refuses with 403, writing nothing, a member who is removed just after the check", async () => {
    await made();
    const res = await edit(1, {}, PAT, deps({ db: afterRead(EDIT_ROW_READ, removeMember(PAT)) }));
    expect(res.status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses with 403, writing nothing, an author demoted to alternate just after the check", async () => {
    await made();
    const res = await edit(
      1,
      {},
      PAT,
      deps({
        db: afterRead(EDIT_ROW_READ, async () => {
          await t.db
            .prepare("UPDATE member_roles SET role = 'alternate' WHERE fingerprint = ?")
            .bind(await fingerprint(PAT, KEY))
            .run();
        }),
      }),
    );
    expect(res.status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
  });

  describe("while an amendment to it is under consideration", () => {
    const amended = async () => {
      await made();
      const parentText = BASE.replace("One.", "Uno.");
      const res = await propose({ parent: 1, changes: [await change("bylaws", parentText.replace("Two.", "Zwei."), parentText)] }, LEE);
      expect(res.status, await res.clone().text()).toBe(201);
    };
    const reworded = async (d?: WriteDeps) => edit(1, { changes: [await change("bylaws", BASE.replace("One.", "Eins."))] }, PAT, d);
    const refused = async (res: Response) => {
      expect([res.status, await json(res)]).toEqual([409, { error: "amendment-pending" }]);
      expect(await one("SELECT current_rev FROM proposals WHERE id = 'A'")).toEqual({ current_rev: 1 });
    };

    it("refuses new wording until the amendment's vote is closed", async () => {
      await amended();
      await lockIt("A.a1", "considering");
      await refused(await reworded());
      await lockIt("A.a1", "draft");
      expect((await reworded()).status).toBe(201);
    });

    it("refuses new wording when the amendment's vote opens just after the check", async () => {
      await amended();
      await refused(await reworded(deps({ db: afterRead(AFTER_CASCADE_READ, () => lockIt("A.a1", "considering")) })));
    });

    it("takes a new title and explanation on the same wording", async () => {
      await amended();
      await lockIt("A.a1", "considering");
      const res = await edit(1, { title: "Clearer", changes: [await change("bylaws", BASE.replace("One.", "Uno."))] });
      expect(res.status, await res.clone().text()).toBe(201);
    });

    it("takes a title sent with an unchanged document and a blank no text uses", async () => {
      await amended();
      await lockIt("A.a1", "considering");
      const res = await edit(1, {
        title: "Clearer",
        changes: [await change("bylaws", BASE.replace("One.", "Uno.")), await change("rules", RULES, RULES)],
        blanks: { N: { label: "Number", candidates: ["5"] } },
      });
      expect(res.status, await res.clone().text()).toBe(201);
    });

    it("refuses a change in a second document", async () => {
      await amended();
      await lockIt("A.a1", "considering");
      const changes = [
        await change("bylaws", BASE.replace("One.", "Uno.")),
        await change("rules", RULES.replace("Alpha.", "Beta."), RULES),
      ];
      await refused(await edit(1, { changes }));
    });

    it("refuses a change to a blank alone", async () => {
      await seed();
      const changes = [await change("bylaws", BASE.replace("One.", "[[N]]."))];
      const blanks = (candidate: string) => ({ N: { label: "Number", candidates: [candidate] } });
      expect((await propose({ changes, blanks: blanks("5") })).status).toBe(201);
      const parentText = BASE.replace("One.", "[[N]].");
      const below = await propose({ parent: 1, changes: [await change("bylaws", parentText.replace("Two.", "Zwei."), parentText)] }, LEE);
      expect(below.status, await below.clone().text()).toBe(201);
      await lockIt("A.a1", "considering");
      await refused(await edit(1, { changes, blanks: blanks("6") }));
      expect((await edit(1, { title: "Clearer", changes, blanks: blanks("5") })).status).toBe(201);
    });

    it("refuses any edit of a proposal that is behind, since it sends the wording on the new text", async () => {
      await amended();
      await lockIt("A.a1", "considering");
      const base = BASE + "Three.\n";
      await setDocument(t.db, "birthday-party", "bylaws", base);
      await refused(await edit(1, { title: "Clearer", changes: [await change("bylaws", base.replace("One.", "Uno."), base)] }));
    });

    it("refuses new wording for a vote two levels below", async () => {
      await amended();
      const text = BASE.replace("One.", "Uno.").replace("Two.", "Zwei.");
      const res = await propose({ parent: 2, changes: [await change("bylaws", text.replace("Zwei.", "Dos."), text)] }, LEE);
      expect(res.status, await res.clone().text()).toBe(201);
      await lockIt("A.a1.a1", "considering");
      await refused(await reworded());
    });
  });

  it("is refused, with nothing written, when the chair puts the wording under consideration just after the check", async () => {
    await made();
    const wrap = (st: D1Statement): D1Statement => ({
      bind: (...v) => wrap(st.bind(...v)),
      first: async () => {
        const r = await st.first();
        await lockIt("A", "considering");
        return r as never;
      },
      all: () => st.all(),
      run: () => st.run(),
    });
    const racing: D1 = {
      prepare: (sql) => (sql.includes(EDIT_ROW_READ) ? wrap(t.db.prepare(sql)) : t.db.prepare(sql)),
      batch: (s) => t.db.batch(s),
    };
    const res = await edit(1, {}, PAT, deps({ db: racing }));
    expect(res.status).toBe(409);
    expect(await count("proposal_revisions")).toBe(1);
    expect(await one("SELECT current_rev FROM proposals")).toEqual({ current_rev: 1 });
  });
});

describe("the set template's required sections", () => {
  const TEMPLATE = [
    { heading: "Justification", role: "rationale", required: true },
    { heading: "Problems" },
    { heading: "Effective date", required: true },
  ];
  const sections = (...headings: string[]) => headings.map((heading) => ({ heading, text: "Text." }));
  const withTemplate = async () => {
    await seed();
    await t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.template', json(?))").bind(JSON.stringify(TEMPLATE)).run();
  };

  it("saves a proposal while required headings are missing", async () => {
    await withTemplate();
    expect((await propose({ sections: sections("Justification") })).status).toBe(201);
    expect((await propose({ sections: [] })).status).toBe(201);
    expect(await count("proposals")).toBe(2);
  });

  it("accepts every required heading, in any order, with optional ones left out and unlisted ones kept as written", async () => {
    await withTemplate();
    const res = await propose({ sections: sections("Effective date", "Why this matters", "Justification") });
    expect(res.status).toBe(201);
    expect(
      JSON.parse((await one<{ s: string }>("SELECT sections_json AS s FROM proposal_revisions")).s).map(
        (x: { heading: string }) => x.heading,
      ),
    ).toEqual(["Effective date", "Why this matters", "Justification"]);
  });

  it("preserves a differently capitalized heading during drafting", async () => {
    await withTemplate();
    expect((await propose({ sections: sections("justification", "Effective date") })).status).toBe(201);
  });

  it("asks nothing of an amendment, new or edited: the template is for proposals", async () => {
    await withTemplate();
    await propose({ sections: sections("Justification", "Effective date") });
    const parentText = BASE.replace("One.", "Uno.");
    const changes = [await change("bylaws", parentText.replace("Two.", "Zwei."), parentText)];
    expect((await propose({ parent: 1, changes, sections: sections("Because") }, LEE)).status).toBe(201);
    expect((await edit(2, { sections: sections("Still because"), changes }, LEE)).status).toBe(201);
  });

  it("allows an edit to leave a required heading empty", async () => {
    await withTemplate();
    await propose({ sections: sections("Justification", "Effective date") });
    expect((await edit(1, { sections: [] })).status).toBe(201);
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("asks nothing of a set whose template lists none, and tolerates a set with no template at all", async () => {
    await seed();
    expect((await propose({ sections: sections("Anything") })).status).toBe(201);
    await t.db.prepare("UPDATE sets SET config_json = json_remove(config_json, '$.template')").run();
    expect((await propose({ sections: sections("Anything") })).status).toBe(201);
    expect((await edit(1, { sections: sections("Else") }, PAT)).status).toBe(201);
  });
});

describe("POST /api/proposal/<n>/withdraw", () => {
  const stack = async () => {
    await seed();
    await propose();
    const p1 = BASE.replace("One.", "Uno.");
    await propose({ parent: 1, changes: [await change("bylaws", p1.replace("Two.", "Zwei."), p1)] }, LEE);
    const p2 = p1.replace("Two.", "Zwei.");
    await propose({ parent: 2, changes: [await change("bylaws", p2 + "Three.\n", p2)] }, LEE);
  };
  const events = async () =>
    (await t.db.prepare("SELECT proposal_id, event_kind, status_id, recorder_name, recorded_date FROM status_events ORDER BY id").all())
      .results;
  const made = async () => {
    await seed();
    await propose();
  };

  it.each(["\u2028", "\u2029", "\u0085", "\u000b", "\u000c", "\r", "\n"])("refuses a note with the line break %j", async (ch) => {
    await made();
    expect((await withdraw(1, { note: `a${ch}b` })).status).toBe(400);
    expect(await count("status_events")).toBe(0);
  });

  it("dates the withdrawal with the day the recorder gives, up to a day ahead of the Worker's UTC day, and refuses any other", async () => {
    await made();
    expect((await withdraw(1, { date: "2026-11-16" })).status).toBe(201);
    expect(await events()).toMatchObject([{ event_kind: "withdraw", recorded_date: "2026-11-16" }]);
    expect((await withdraw(1, { action: "restore", expectedRev: 1, date: "2026-11-20" })).status).toBe(400);
    expect((await withdraw(1, { action: "restore", expectedRev: 1, date: "yesterday" })).status).toBe(400);
    expect(await (await withdraw(1, { action: "restore", expectedRev: 1, date: "2026-11-20" })).json()).toEqual({ error: "bad-date" });
  });

  it("withdraws an open draft: state changes, status and lock stay, the event names who", async () => {
    await made();
    const res = await withdraw(1);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ ok: true, id: "A", number: 1 });
    expect(await one("SELECT state, status_id, lock_state, current_rev FROM proposals")).toEqual({
      state: "withdrawn",
      status_id: "discussing",
      lock_state: "draft",
      current_rev: 1,
    });
    expect(await events()).toEqual([
      { proposal_id: "A", event_kind: "withdraw", status_id: "discussing", recorder_name: "Pat Member", recorded_date: "2026-11-17" },
    ]);
    expect(await version()).toBe(3);
    expect((await assembleSnapshot(t.db)).sets[0]!.proposals[0]).toMatchObject({
      state: "withdrawn",
      stateHistory: [{ event: "withdraw", by: "Pat Member", date: "2026-11-17" }],
    });
  });

  describe("naming what replaces it", () => {
    const notes = async () =>
      (await t.db.prepare("SELECT proposal_id AS id, note FROM status_events ORDER BY id").all<{ id: string; note: string | null }>())
        .results;
    const two = async () => {
      await made(); // A
      await propose({ title: "Second" }, LEE); // B
    };
    const found = async (id: string) => {
      const set = (await assembleSnapshot(t.db)).sets[0]!;
      return replacedBy(
        set,
        set.proposals.find((p) => p.id === id)!,
      )?.id;
    };

    it("stores the replacement as the note's last clause, and a restore ends it", async () => {
      await two();
      expect((await withdraw(1, { replacedBy: "B" })).status).toBe(201);
      expect(await notes()).toEqual([{ id: "A", note: "Replaced by #B" }]);
      expect(await found("A")).toBe("B");
      expect((await withdraw(1, { action: "restore" })).status).toBe(201);
      expect(await found("A")).toBeUndefined();
      expect((await withdraw(1, { note: "Merged", replacedBy: "B" })).status).toBe(201);
      expect((await notes()).at(-1)).toEqual({ id: "A", note: "Merged; replaced by #B" });
      expect(await found("A")).toBe("B");
    });

    it("refuses itself, its own amendment, an unknown id, another set's, and one that is not open", async () => {
      await stack(); // A, with an amendment that has its own
      await propose({ title: "Second" }, LEE); // B
      await addSet(t.db, "other");
      await addProposal(t.db, { set: "other", id: "Q", number: 90, title: "Theirs", changes: {} });
      const below = (await t.db.prepare("SELECT id FROM proposals WHERE parent_id IS NOT NULL").all<{ id: string }>()).results.map(
        (r) => r.id,
      );
      expect(below).toHaveLength(2);
      for (const id of ["A", ...below, "ZZ", "Q"]) {
        const res = await withdraw(1, { replacedBy: id });
        expect([id, res.status, await json(res)]).toEqual([id, 409, { error: "bad-replacement" }]);
      }
      for (const state of ["withdrawn", "cycle-closed", "folded"]) {
        await setState("B", state);
        expect(await json(await withdraw(1, { replacedBy: "B" })), state).toEqual({ error: "bad-replacement" });
      }
      expect(await count("status_events")).toBe(0);
    });

    it("refuses it on a restore, a malformed id, and a note that is too long with the clause", async () => {
      await two();
      for (const replacedBy of ["", "#B", 2, null, { toString: 1, valueOf: 1 }])
        expect((await withdraw(1, { replacedBy })).status).toBe(400);
      expect((await withdraw(1, { note: "x".repeat(490), replacedBy: "B" })).status).toBe(400);
      expect(await count("status_events")).toBe(0);
      expect((await withdraw(1)).status).toBe(201);
      expect((await withdraw(1, { action: "restore", replacedBy: "B" })).status).toBe(400);
    });

    it("writes nothing when the replacement is withdrawn between the check and the commit", async () => {
      await two();
      const db = afterRead(AFTER_CASCADE_READ, () => setState("B", "withdrawn"));
      expect(await json(await withdraw(1, { replacedBy: "B" }, PAT, deps({ db })))).toEqual({ error: "bad-replacement" });
      expect(await one("SELECT state FROM proposals WHERE id = 'A'")).toEqual({ state: "open" });
      expect(await count("status_events")).toBe(0);
    });

    it("does not stand in for the chair's own note, and leaves the amendments' notes alone", async () => {
      await stack();
      await propose({ title: "Second" }, LEE);
      expect(await json(await withdraw(1, { replacedBy: "B" }, CHAIR))).toEqual({ error: "note-required" });
      expect((await withdraw(1, { note: "Merged", replacedBy: "B" }, CHAIR)).status).toBe(201);
      const [own, ...others] = await notes();
      expect(own).toEqual({ id: "A", note: "Merged; replaced by #B" });
      expect(others.map((e) => e.note)).toEqual(Array(2).fill("Withdrawn with its parent, proposal A"));
    });
  });

  it("refuses a second withdrawal and anything that is not open", async () => {
    await made();
    expect((await withdraw(1)).status).toBe(201);
    expect(await json(await withdraw(1))).toEqual({ error: "closed" });
    expect(await count("status_events")).toBe(1);
  });

  it("lets the author or the chair withdraw, and refuses another member or an alternate", async () => {
    await made();
    expect((await withdraw(1, {}, LEE)).status).toBe(403);
    expect((await withdraw(1, {}, ALT)).status).toBe(403);
    expect(await json(await withdraw(1, {}, CHAIR))).toEqual({ error: "note-required" }); // not the chair's draft: say why
    expect((await withdraw(1, { note: "At the author's request" }, CHAIR)).status).toBe(201);
  });

  it("refuses with 409 once the wording is under consideration or decided", async () => {
    await made();
    for (const lock of ["considering", "decided"]) {
      await lockIt("A", lock);
      expect(await json(await withdraw(1)), lock).toEqual({ error: "locked" });
    }
    expect(await count("status_events")).toBe(0);
  });

  it("refuses a stale expectedRev", async () => {
    await made();
    await edit(1);
    expect(await json(await withdraw(1))).toEqual({ error: "stale-revision" });
  });

  it("is not defeated by an unrelated write landing between the check and the commit", async () => {
    await made();
    const comment = async () => {
      await t.db.batch([
        t.db
          .prepare(
            "INSERT INTO comments (set_id, proposal_id, author_name, body, created_at) VALUES ('birthday-party', 'A', 'Lee', 'x', ?)",
          )
          .bind(NOW),
        t.db.prepare("UPDATE instance_settings SET data_version = data_version + 1"),
      ]);
    };
    const res = await call(
      "/api/proposal/1/withdraw",
      { set: "birthday-party", expectedRev: 1, action: "withdraw" },
      PAT,
      deps({ db: afterRead(AFTER_CASCADE_READ, comment) }),
    );
    expect(res.status).toBe(201);
    expect(await one("SELECT state FROM proposals")).toEqual({ state: "withdrawn" });
  });

  it("answers 404 for another set's number, for withdraw and restore alike", async () => {
    await made();
    await addSet(t.db, "other");
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'other', 'member')")
      .bind(await fingerprint(PAT, KEY))
      .run();
    for (const action of ["withdraw", "restore"]) expect((await withdraw(1, { set: "other", action })).status, action).toBe(404);
    expect(await one("SELECT state FROM proposals")).toEqual({ state: "open" });
  });

  it("refuses with 403, writing nothing, a member who is removed just after the check", async () => {
    await made();
    const res = await call(
      "/api/proposal/1/withdraw",
      { set: "birthday-party", expectedRev: 1, action: "withdraw" },
      PAT,
      deps({ db: afterRead("FROM proposals WHERE set_id = ? AND number = ?", removeMember(PAT)) }),
    );
    expect(res.status).toBe(403);
    expect(await one("SELECT state FROM proposals")).toEqual({ state: "open" });
    expect(await count("status_events")).toBe(0);
  });

  it("writes nothing when another member's proposal holds the number by the commit: the author's right was judged on the old one", async () => {
    await made();
    const swap = async () =>
      void (await t.db
        .prepare("UPDATE proposals SET proposer_fingerprint = ? WHERE set_id = 'birthday-party'")
        .bind(await fingerprint(LEE, KEY))
        .run());
    const READ = "FROM proposals WHERE set_id = ? AND number = ?";
    const res = await call(
      "/api/proposal/1/withdraw",
      { set: "birthday-party", expectedRev: 1, action: "withdraw" },
      PAT,
      deps({ db: afterRead(READ, swap) }),
    );
    expect(res.status).toBe(403);
    expect(await one("SELECT state FROM proposals")).toEqual({ state: "open" });
    expect(await count("status_events")).toBe(0);
    await t.db
      .prepare("UPDATE proposals SET state = 'withdrawn', proposer_fingerprint = ?")
      .bind(await fingerprint(PAT, KEY))
      .run();
    const again = await call(
      "/api/proposal/1/withdraw",
      { set: "birthday-party", expectedRev: 1, action: "restore" },
      PAT,
      deps({ db: afterRead(READ, swap) }),
    );
    expect(again.status).toBe(403);
    expect(await one("SELECT state FROM proposals")).toEqual({ state: "withdrawn" });
    expect(await count("status_events")).toBe(0);
  });

  it("writes nothing when the proposal's status changed between a withdrawal's check and its commit", async () => {
    await made();
    const move = async () => void (await t.db.prepare("UPDATE proposals SET status_id = 'adopted' WHERE set_id = 'birthday-party'").run());
    const res = await call(
      "/api/proposal/1/withdraw",
      { set: "birthday-party", expectedRev: 1, action: "withdraw" },
      PAT,
      deps({ db: afterRead("FROM proposals WHERE set_id = ? AND number = ?", move) }),
    );
    expect(res.status).not.toBe(201);
    expect(await one("SELECT state FROM proposals")).toEqual({ state: "open" });
    expect(await count("status_events")).toBe(0);
  });

  it("writes no revision when the author changed between an edit's check and its commit", async () => {
    await made();
    const swap = async () =>
      void (await t.db
        .prepare("UPDATE proposals SET proposer_fingerprint = ? WHERE set_id = 'birthday-party'")
        .bind(await fingerprint(LEE, KEY))
        .run());
    expect((await edit(1, {}, PAT, deps({ db: afterRead(EDIT_ROW_READ, swap) }))).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
  });

  describe("the cascade to amendments", () => {
    it("withdraws the open amendments of a proposal, and theirs, in the same transaction, each with its own event", async () => {
      await stack();
      expect((await withdraw(1)).status).toBe(201);
      expect((await t.db.prepare("SELECT id, state FROM proposals ORDER BY number").all()).results).toEqual([
        { id: "A", state: "withdrawn" },
        { id: "A.a1", state: "withdrawn" },
        { id: "A.a1.a1", state: "withdrawn" },
      ]);
      expect((await events()).map((e) => [e["proposal_id"], e["event_kind"]])).toEqual(
        [
          ["A.a1", "withdraw"],
          ["A.a1.a1", "withdraw"],
          ["A", "withdraw"],
        ].sort(),
      );
      expect(await version()).toBe(5);
    });

    it("leaves an adopted (decided) amendment and one already closed alone", async () => {
      await stack();
      await lockIt("A.a1.a1", "decided");
      await setState("A.a1", "folded");
      expect((await withdraw(1)).status).toBe(201);
      expect((await t.db.prepare("SELECT id, state FROM proposals ORDER BY number").all()).results).toEqual([
        { id: "A", state: "withdrawn" },
        { id: "A.a1", state: "folded" },
        { id: "A.a1.a1", state: "open" },
      ]);
    });

    it("refuses the whole withdrawal, changing nothing, while an amendment is under consideration", async () => {
      await stack();
      await lockIt("A.a1", "considering");
      expect(await json(await withdraw(1))).toEqual({ error: "amendment-locked" });
      expect((await t.db.prepare("SELECT state FROM proposals").all()).results.every((r) => r["state"] === "open")).toBe(true);
      expect(await count("status_events")).toBe(0);
    });

    it("withdraws an amendment that is proposed after the check but before the commit", async () => {
      await made();
      const late = async () => {
        const p = BASE.replace("One.", "Uno.");
        await addProposal(t.db, {
          id: "A.a1",
          number: 2,
          parent: "A",
          changes: { bylaws: p.replace("Two.", "Zwei.") },
          baseShas: { bylaws: await sha(p) },
        });
      };
      const res = await call(
        "/api/proposal/1/withdraw",
        { set: "birthday-party", expectedRev: 1, action: "withdraw" },
        PAT,
        deps({ db: afterRead(AFTER_CASCADE_READ, late) }),
      );
      expect(res.status).toBe(201);
      expect((await json(res))["affected"]).toEqual(["A", "A.a1"]);
      expect((await t.db.prepare("SELECT state FROM proposals ORDER BY number").all()).results.map((r) => r["state"])).toEqual([
        "withdrawn",
        "withdrawn",
      ]);
    });

    it("can withdraw an amendment alone without touching its parent", async () => {
      await stack();
      expect((await withdraw(2, {}, LEE)).status).toBe(201);
      expect((await t.db.prepare("SELECT id, state FROM proposals ORDER BY number").all()).results.map((r) => r["state"])).toEqual([
        "open",
        "withdrawn",
        "withdrawn",
      ]);
    });
  });

  describe("restore", () => {
    const restore = (n: number, as = PAT, over: Record<string, unknown> = {}) => withdraw(n, { action: "restore", ...over }, as);

    it("reopens a withdrawn proposal with the status and lock it had", async () => {
      await made();
      await addStatusEvent(t.db, { proposal: "A", status: "discussing", kind: "consider", boundRev: 1 });
      await t.db.prepare("UPDATE proposals SET lock_state = 'considering'").run();
      await t.db.prepare("UPDATE proposals SET state = 'withdrawn'").run();
      // Restoration never bypasses a remaining lock, and does not change it either.
      const res = await restore(1);
      expect(res.status).toBe(201);
      expect(await one("SELECT state, status_id, lock_state FROM proposals")).toEqual({
        state: "open",
        status_id: "discussing",
        lock_state: "considering",
      });
      expect((await events()).at(-1)).toMatchObject({ event_kind: "restore", recorder_name: "Pat Member" });
    });

    it("refuses to restore what is not withdrawn, and a cycle-closed or folded proposal", async () => {
      await made();
      expect(await json(await restore(1))).toEqual({ error: "not-withdrawn" });
      for (const state of ["cycle-closed", "folded"]) {
        await setState("A", state);
        expect(await json(await restore(1)), state).toEqual({ error: "not-withdrawn" });
      }
    });

    it("refuses to restore once the set is in another cycle, and when it moves on after the check", async () => {
      const move = (cycle: string) =>
        t.db.prepare("UPDATE sets SET config_json = json_set(config_json, '$.cycle', ?) WHERE id = 'birthday-party'").bind(cycle).run();
      await seed();
      await move("2027 Term");
      await propose();
      await withdraw(1);
      const raced = await withdraw(
        1,
        { action: "restore" },
        PAT,
        deps({
          db: afterRead(
            (sql) => sql.startsWith("WITH RECURSIVE a(id)"),
            () => move("2029"),
          ),
        }),
      );
      expect([raced.status, await json(raced)]).toEqual([409, { error: "cycle-over" }]);
      expect(await json(await restore(1))).toEqual({ error: "cycle-over" });
      // The same slug is the same cycle, relabelled.
      await move("2027 term");
      expect((await restore(1)).status).toBe(201);
    });

    it("refuses to restore an amendment while its parent is withdrawn", async () => {
      await made();
      const p = BASE.replace("One.", "Uno.");
      await propose({ parent: 1, changes: [await change("bylaws", p.replace("Two.", "Zwei."), p)] }, LEE);
      await withdraw(1);
      expect(await json(await restore(2, LEE))).toEqual({ error: "parent-closed" });
      expect((await restore(1)).status).toBe(201);
      expect((await restore(2, LEE)).status).toBe(201);
    });

    it("refuses to restore under a withdrawn grandparent, even when the parent between stayed open", async () => {
      await stack();
      await lockIt("A.a1", "decided"); // an adopted amendment stays open when its parent is withdrawn
      await withdraw(1);
      expect(await json(await restore(3, LEE))).toEqual({ error: "parent-closed" });
      await restore(1);
      expect((await restore(3, LEE)).status).toBe(201);
    });

    it("lets only the author or the chair restore", async () => {
      await made();
      await withdraw(1);
      expect((await restore(1, LEE)).status).toBe(403);
      expect(await json(await restore(1, CHAIR))).toEqual({ error: "note-required" });
      expect((await restore(1, CHAIR, { note: "Author asked to reopen it" })).status).toBe(201);
    });
  });
});

describe("POST /api/proposal/<n>/hold-over", () => {
  const hold = (over: Record<string, unknown> = {}, as = CHAIR, d: WriteDeps = deps()) =>
    call("/api/proposal/1/hold-over", { set: "birthday-party", to: "2026-12-15", note: "Out of time", ...over }, as, d);

  it("says the status changed (409 status-changed) when another session records one after the read, and writes nothing", async () => {
    await seed();
    await propose();
    const raced = afterRead("SELECT id, parent_id, proposer_fingerprint, state, lock_state, status_id", () =>
      t.db.prepare("UPDATE proposals SET status_id = 'pending' WHERE number = 1").run(),
    );
    expect(await json(await hold({}, CHAIR, deps({ db: raced })))).toEqual({ error: "status-changed" });
    expect(await count("status_events")).toBe(0);
  });

  it("records the date it is held over to and changes nothing else; the snapshot lists it with the changes of state", async () => {
    await seed();
    await propose();
    const before = await one("SELECT status_id, state, lock_state, current_rev FROM proposals WHERE number = 1");
    expect((await hold({ date: "2026-11-16" })).status).toBe(201);
    expect(await one("SELECT status_id, state, lock_state, current_rev FROM proposals WHERE number = 1")).toEqual(before);
    const p = (await assembleSnapshot(t.db)).sets[0]!.proposals[0]!;
    expect(p.stateHistory).toEqual([
      {
        id: expect.stringMatching(/^\d+$/),
        event: "held-over",
        by: expect.any(String),
        date: "2026-11-16",
        note: "Out of time",
        to: "2026-12-15",
      },
    ]);
  });

  it("is the chair's alone, needs a note and a date to hold it to no earlier than the meeting, and refuses a decided or closed item", async () => {
    await seed();
    await propose();
    expect((await hold({}, PAT)).status).toBe(403);
    expect(await json(await hold({ date: "2026-11-20" }))).toEqual({ error: "bad-date" });
    for (const over of [{ note: undefined }, { note: " " }, { to: "soon" }, { to: "2026-11-16" }, { to: "2026-02-30" }])
      expect((await hold(over)).status, JSON.stringify(over)).toBe(400);
    await lockIt("A", "decided");
    expect(await json(await hold())).toEqual({ error: "decided" });
    await t.db.prepare("UPDATE proposals SET state = 'withdrawn', lock_state = 'draft'").run();
    expect(await json(await hold())).toEqual({ error: "closed" });
    expect(await count("status_events")).toBe(0);
  });
});

describe("POST /api/proposal/<n>/hold-over/undo", () => {
  const hold = (to = "2026-12-15") => call("/api/proposal/1/hold-over", { set: "birthday-party", to, note: "Out of time" }, CHAIR);
  const holdId = async () => (await one<{ id: number }>("SELECT max(id) AS id FROM status_events WHERE event_kind = 'held-over'")).id;
  const undo = (event: unknown, over: Record<string, unknown> = {}, as = CHAIR, d: WriteDeps = deps()) =>
    call("/api/proposal/1/hold-over/undo", { set: "birthday-party", event, ...over }, as, d);
  const held = async () => {
    await seed();
    await propose();
    expect((await hold()).status).toBe(201);
    return holdId();
  };
  const proposal = async () => (await assembleSnapshot(t.db)).sets[0]!.proposals[0]!;
  const event = (kind: string) =>
    t.db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_name, recorded_date, created_at) VALUES ('birthday-party', 'A', 'discussing', ?, 'Chris Chair', '2026-11-16', 'n')",
      )
      .bind(kind)
      .run();

  it("takes the hold back with a second event, keeping both and changing nothing else", async () => {
    const id = await held();
    const before = await one("SELECT status_id, state, lock_state, current_rev FROM proposals WHERE number = 1");
    expect((await undo(id, { date: "2026-11-16" })).status).toBe(201);
    expect(await one("SELECT status_id, state, lock_state, current_rev FROM proposals WHERE number = 1")).toEqual(before);
    const p = await proposal();
    expect(p.stateHistory.map((e) => [e.event, e.undoes, e.to])).toEqual([
      ["held-over", undefined, "2026-12-15"],
      ["hold-undone", String(id), undefined],
    ]);
    expect(heldOver((await assembleSnapshot(t.db)).sets[0]!, p)).toBeNull();
  });

  it("lets an earlier hold stand again", async () => {
    await held();
    expect((await hold("2026-12-20")).status).toBe(201);
    expect((await undo(await holdId())).status).toBe(201);
    const set = (await assembleSnapshot(t.db)).sets[0]!;
    expect(heldOver(set, set.proposals[0]!)?.to).toBe("2026-12-15");
  });

  it("refuses a second identical send and writes no second row", async () => {
    const id = await held();
    expect((await undo(id)).status).toBe(201);
    const v = await version();
    expect(await json(await undo(id))).toEqual({ error: "hold-changed" });
    expect([await count("status_events"), await version()]).toEqual([2, v]);
  });

  it("is the chair's alone and refuses a bad request, date, number, event or state", async () => {
    const id = await held();
    expect((await undo(id, {}, PAT)).status).toBe(403);
    for (const bad of [undefined, String(id), 0, 1.5]) expect(await json(await undo(bad)), String(bad)).toEqual({ error: "bad-request" });
    expect(await json(await undo(id, { set: "No Such" }))).toEqual({ error: "bad-request" });
    expect(await json(await undo(id, { date: "2026-11-20" }))).toEqual({ error: "bad-date" });
    expect(await json(await call("/api/proposal/9/hold-over/undo", { set: "birthday-party", event: id }, CHAIR))).toEqual({
      error: "not-found",
    });
    expect(await json(await undo(id + 7))).toEqual({ error: "hold-changed" });
    await lockIt("A", "decided");
    expect(await json(await undo(id))).toEqual({ error: "decided" });
    await lockIt("A", "draft");
    await setState("A", "withdrawn");
    expect(await json(await undo(id))).toEqual({ error: "closed" });
    expect(await count("status_events")).toBe(1);
  });

  it.each(["withdraw", "restore", "fold", "cycle-closed"])("refuses a hold that a %s came after", async (kind) => {
    const id = await held();
    await event(kind);
    expect(await json(await undo(id))).toEqual({ error: "hold-changed" });
    expect(await count("status_events")).toBe(2);
  });

  it.each([
    ["a later hold", () => hold("2026-12-20"), "hold-changed", 2],
    ["the same undo", async () => undo(await holdId()), "hold-changed", 2],
    ["a decision", () => lockIt("A", "decided"), "decided", 1],
    ["the chair's removal", removeMember(CHAIR), "forbidden", 1],
  ] as const)("writes nothing when %s lands between its read and its write", async (_, meanwhile, error, rows) => {
    const id = await held();
    // Only the standalone read, not the same text inside the batch's guard (a wrapped statement cannot be batched).
    const raced = afterRead((sql) => sql.startsWith("SELECT 1 FROM status_events h"), meanwhile);
    expect(await json(await undo(id, {}, CHAIR, deps({ db: raced })))).toEqual({ error });
    expect(await count("status_events")).toBe(rows);
  });
});

describe("POST /api/proposal/<n>/alternatives", () => {
  const relate = (n: number, alternatives: unknown, expectedRev: number, as = CHAIR) =>
    call(`/api/proposal/${n}/alternatives`, { set: "birthday-party", expectedRev, alternatives }, as);
  const snap = async (n: number) => (await assembleSnapshot(t.db)).sets[0]!.proposals.find((p) => p.number === n)!;

  it("lets the chair set and clear the competing-version link as a new revision that keeps the wording", async () => {
    await seed();
    await propose();
    await propose({}, LEE);
    const before = await snap(2);
    const res = await relate(2, ["A"], 1);
    expect(res.status).toBe(201);
    expect(await snap(2)).toMatchObject({ alternatives: ["A"], revision: 2, wordingRevision: before.wordingRevision, title: before.title });
    expect((await relate(2, [], 2)).status).toBe(201);
    expect((await snap(2)).alternatives).toEqual([]);
  });

  it("writes nothing when the alternatives sent are the ones already recorded", async () => {
    await seed();
    await propose();
    await propose({}, LEE);
    expect((await relate(2, ["A"], 1)).status).toBe(201);
    const v = await version();
    const again = await relate(2, ["A", "A"], 2);
    expect(again.status).toBe(201);
    expect(await json(again)).toMatchObject({ revision: 2, dataVersion: v });
    expect([await count("proposal_revisions"), await version()]).toEqual([3, v]);
  });

  it("refuses a proposal and anything above or below it as competing versions, filed so or set by the chair", async () => {
    await seed();
    await propose();
    const on = async (text: string, was: string) => [await change("bylaws", text, was)];
    const [uno, zwei, drei] = ["Uno.", "Zwei.", "Drei."].map((w) => BASE.replace("One.", w)) as [string, string, string];
    const refused = { error: "related-alternative" };
    const amend = async (alternatives: string[]) => propose({ parent: 1, changes: await on(zwei, uno), alternatives }, LEE);
    expect(await json(await amend(["A"]))).toEqual(refused);
    expect((await amend([])).status).toBe(201);
    const below = async (alternatives: string[]) => propose({ parent: 2, changes: await on(drei, zwei), alternatives }, LEE);
    expect(await json(await below(["A"]))).toEqual(refused);
    expect((await below([])).status).toBe(201);
    await propose({}, LEE);
    const rows = await count("proposal_revisions");
    for (const [n, other] of [
      [2, "A"],
      [1, "A.a1"],
      [1, "A.a1.a1"],
      [3, "A"],
      [3, "A.a1"],
    ] as const) {
      const res = await relate(n, [other], 1);
      expect([n, other, res.status, await json(res)]).toEqual([n, other, 409, refused]);
    }
    expect(await json(await relate(1, ["B", "A.a1"], 1))).toEqual(refused);
    expect(await count("proposal_revisions")).toBe(rows);
    // Another proposal, and another amendment to the same one, still can be.
    expect((await relate(2, ["B"], 1)).status).toBe(201);
    expect((await amend(["A.a1"])).status).toBe(201);
  });

  it("keeps a pair v0.11.0 stored when its author or the chair saves, and refuses to add another", async () => {
    await seed();
    await propose();
    const on = async (text: string, was: string) => [await change("bylaws", text, was)];
    const [uno, zwei] = ["Uno.", "Zwei."].map((w) => BASE.replace("One.", w)) as [string, string];
    expect((await propose({ parent: 1, changes: await on(zwei, uno) }, LEE)).status).toBe(201);
    expect((await propose({}, LEE)).status).toBe(201);
    await t.db.prepare("UPDATE proposal_revisions SET alternatives_json = '[\"A\"]' WHERE proposal_id = 'A.a1'").run();
    const edit = async (n: number, rev: number, alternatives: string[], as: string) =>
      call(`/api/proposal/${n}/edit`, { set: "birthday-party", expectedRev: rev, title: "Renamed", sections: [], alternatives }, as);
    expect((await edit(2, 1, ["A"], LEE)).status).toBe(201);
    expect((await relate(2, ["A", "B"], 2)).status).toBe(201);
    expect((await edit(2, 3, ["B"], LEE)).status).toBe(201); // taken out, it cannot come back
    expect(await json(await edit(2, 4, ["A", "B"], LEE))).toEqual({ error: "related-alternative" });
    expect(await json(await relate(1, ["A.a1"], 1))).toEqual({ error: "related-alternative" });
  });

  it("refuses anyone but the chair, a stale revision, an unknown or self link, and a decided item", async () => {
    await seed();
    await propose();
    await propose({}, LEE);
    expect((await relate(2, ["A"], 1, LEE)).status).toBe(403);
    expect(await json(await relate(2, ["A"], 9))).toEqual({ error: "stale-revision" });
    expect((await relate(2, ["ZZ"], 1)).status).toBe(400);
    expect((await relate(2, "A", 1)).status).toBe(400);
    expect((await relate(1, ["A"], 1)).status).toBe(400);
    await lockIt("A", "decided");
    expect(await json(await relate(1, [], 1))).toEqual({ error: "decided" });
    expect(await count("proposal_revisions")).toBe(2);
  });
});
