// POST /api/proposal/<n>/rebase (SPEC §5, Keeping proposals current): Update appends a 'rebase' revision written on the current base.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { sha256Hex as sha } from "../core/hash";
import { autoTitle } from "../core/autoTitle";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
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
  { id: "listed", label: "Listed", applies_to: ["proposal"], in_package: true },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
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
const change = async (doc: string, text: string, base: string) => ({ doc, baseSha: await sha(base), text });
const propose = async (changes: Array<{ doc: string; baseSha: string; text: string }>, over: Record<string, unknown> = {}, as = PAT) =>
  call(
    "/api/propose",
    { set: "birthday-party", title: "Move it", sections: [{ heading: "Justification", text: "Because." }], changes, ...over },
    as,
  );
const rebase = (n: number, over: Record<string, unknown> = {}, as = PAT, d?: WriteDeps) =>
  call(`/api/proposal/${n}/rebase`, { set: "birthday-party", expectedRev: 1, ...over }, as, d);
const edit = async (n: number, changes: Array<{ doc: string; baseSha: string; text: string }>, expectedRev = 1) =>
  call(`/api/proposal/${n}/edit`, {
    set: "birthday-party",
    expectedRev,
    title: "Move it",
    sections: [{ heading: "Justification", text: "Because." }],
    changes,
  });
const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const count = async (table: string) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).n;
const version = async () => (await one<{ v: number }>("SELECT data_version AS v FROM instance_settings")).v;
const rev = (id: string, r: number) =>
  one<Record<string, string>>("SELECT * FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = ? AND rev = ?", id, r);
const changesOf = async (id: string, r: number) =>
  JSON.parse((await rev(id, r))["changes_json"]!) as Array<{ docId: string; baseSha: string; text: string }>;
const setState = (id: string, col: string, v: string) =>
  t.db.prepare(`UPDATE proposals SET ${col} = ? WHERE set_id = 'birthday-party' AND id = ?`).bind(v, id).run();

const UNO = BASE.replace("One.", "Uno.");
/** A proposal by Pat that changes One. to Uno., and then the adopted text moves on: Three. becomes Drei. */
const behindProposal = async () => {
  await seed();
  expect((await propose([await change("bylaws", UNO, BASE)])).status).toBe(201);
  return setDocument(t.db, "birthday-party", "bylaws", BASE.replace("Three.", "Drei."));
};
const NEW_BASE = BASE.replace("Three.", "Drei.");

describe("an automatic title", () => {
  const titleOf = (text: string) => autoTitle([{ structure: undefined, base: BASE, text }]);
  const BOTH = UNO.replace("Three.", "Drei.");
  const title = async (r: number) => (await rev("A", r))["title"];

  it("is written again by the author's edit, and by Update when part of the change is already adopted", async () => {
    await seed();
    await propose([await change("bylaws", UNO, BASE)], { title: titleOf(UNO) });
    const res = await call("/api/proposal/1/edit", {
      set: "birthday-party",
      expectedRev: 1,
      title: titleOf(UNO),
      sections: [],
      changes: [await change("bylaws", BOTH, BASE)],
    });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await title(2)).toBe(titleOf(BOTH));
    await setDocument(t.db, "birthday-party", "bylaws", NEW_BASE);
    expect((await rebase(1, { expectedRev: 2 })).status).toBe(201);
    const updated = autoTitle([{ structure: undefined, base: NEW_BASE, text: BOTH }]);
    expect(updated).not.toBe(titleOf(BOTH));
    expect(await title(3)).toBe(updated);
  });

  it("is left alone once a person has typed one", async () => {
    await seed();
    await propose([await change("bylaws", UNO, BASE)]);
    expect((await edit(1, [await change("bylaws", BOTH, BASE)])).status).toBe(201);
    expect(await title(2)).toBe("Move it");
  });
});

describe("POST /api/proposal/<n>/rebase", () => {
  it("appends a rebase revision written on the current adopted text, keeping the author's change and the earlier revision", async () => {
    const newSha = await behindProposal();
    await t.db.prepare("UPDATE proposal_revisions SET origin_text = 'From 2024', report_number = '7'").run();
    const before = await rev("A", 1);
    const res = await rebase(1);
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({ ok: true, id: "A", number: 1, revision: 2, dataVersion: 3 });
    expect(await changesOf("A", 2)).toEqual([{ docId: "bylaws", baseSha: newSha, text: UNO.replace("Three.", "Drei.") }]);
    expect(await rev("A", 2)).toMatchObject({
      reason: "rebase",
      editor_name: "Pat Member",
      title: "Move it",
      origin_text: "From 2024",
      report_number: "7",
      created_at: "2026-11-17T09:00:00Z",
    });
    expect(await rev("A", 1)).toEqual(before);
    expect((await one<{ r: number }>("SELECT current_rev AS r FROM proposals")).r).toBe(2);
  });

  it("refuses to rebase a declared minority report", async () => {
    await behindProposal();
    await addProposal(t.db, { set: "birthday-party", id: "Z", number: 9, changes: {} });
    await t.db
      .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'Z', 'n')")
      .run();
    const res = await rebase(1);
    expect([res.status, (await json(res))["error"]]).toEqual([409, "minority-report"]);
  });

  it("leaves a document that is not behind exactly as it was and rebases only the one that is", async () => {
    await seed();
    const rulesNew = RULES.replace("Alpha.", "Uno.");
    await propose([await change("bylaws", UNO, BASE), await change("rules", rulesNew, RULES)]);
    const newSha = await setDocument(t.db, "birthday-party", "bylaws", NEW_BASE);
    expect((await rebase(1)).status).toBe(201);
    expect(await changesOf("A", 2)).toEqual([
      { docId: "bylaws", baseSha: newSha, text: UNO.replace("Three.", "Drei.") },
      { docId: "rules", baseSha: await sha(RULES), text: rulesNew },
    ]);
  });

  it("refuses with 409 not-behind when the proposal is already on the current text", async () => {
    await seed();
    await propose([await change("bylaws", UNO, BASE)]);
    expect(await json(await rebase(1))).toEqual({ error: "not-behind" });
    expect(await count("proposal_revisions")).toBe(1);
    expect(await version()).toBe(2);
  });

  it("refuses with 409 already-in-base when every edit is already in the adopted text: nothing is left to update", async () => {
    await seed();
    await propose([await change("bylaws", UNO, BASE)]);
    await setDocument(t.db, "birthday-party", "bylaws", UNO);
    expect(await json(await rebase(1))).toEqual({ error: "already-in-base" });
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses with 409 rebase-conflict, writing nothing, when the adopted change overlaps the proposal's", async () => {
    await seed();
    await propose([await change("bylaws", UNO, BASE)]);
    await setDocument(t.db, "birthday-party", "bylaws", BASE.replace("One.", "Eins."));
    expect(await json(await rebase(1))).toEqual({ error: "rebase-conflict" });
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses rather than guess when the text it was written on cannot be found", async () => {
    await seed();
    await propose([await change("bylaws", UNO, BASE)]);
    await t.db
      .prepare("DELETE FROM base_texts WHERE set_id = 'birthday-party' AND doc_id = 'bylaws' AND sha = ?")
      .bind(await sha(BASE))
      .run();
    await setDocument(t.db, "birthday-party", "bylaws", NEW_BASE);
    await t.db
      .prepare("DELETE FROM base_texts WHERE sha = ?")
      .bind(await sha(BASE))
      .run();
    expect(await json(await rebase(1))).toEqual({ error: "base-unavailable" });
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses a stale revision, a proposal whose vote is open, and one that is not open, without writing", async () => {
    await behindProposal();
    expect(await json(await rebase(1, { expectedRev: 2 }))).toEqual({ error: "stale-revision" });
    await setState("A", "lock_state", "considering");
    expect(await json(await rebase(1))).toEqual({ error: "locked" });
    await setState("A", "lock_state", "draft");
    await setState("A", "state", "withdrawn");
    expect(await json(await rebase(1))).toEqual({ error: "closed" });
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("lets the chair update another author's proposal while refusing other members", async () => {
    await behindProposal();
    for (const who of [LEE, ALT, "stranger@example.org"]) expect((await rebase(1, {}, who)).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
    expect((await rebase(1, {}, CHAIR)).status).toBe(201);
    expect((await one<{ n: string }>("SELECT editor_name AS n FROM proposal_revisions WHERE rev = 2")).n).toBe("Chris Chair");
  });

  it("lets an instance admin without a set role update another author's draft", async () => {
    await behindProposal();
    await addMember(t.db, { fingerprint: await fingerprint("admin@example.org", KEY), name: "Admin", admin: true });
    expect((await rebase(1, {}, "admin@example.org")).status).toBe(201);
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("reserves bulk updates for a chair or admin and checks the live package", async () => {
    await behindProposal();
    expect((await rebase(1, { scope: "all", expectedId: "A" }, PAT)).status).toBe(403);
    expect(await json(await rebase(1, { scope: "package", expectedId: "B" }, CHAIR))).toEqual({ error: "stale-revision" });
    // Not in the package: it has the status it was filed with.
    expect(await json(await rebase(1, { scope: "package", expectedId: "A" }, CHAIR))).toEqual({ error: "out-of-package" });
    expect(await count("proposal_revisions")).toBe(1);
    expect((await rebase(1, { scope: "all", expectedId: "A" }, CHAIR)).status).toBe(201);
  });

  it.each(["status", "configuration"])("checks package %s again in the commit", async (part) => {
    await behindProposal();
    await setState("A", "status_id", "listed");
    const racing = afterRead("FROM base_texts", async () => {
      if (part === "status") await setState("A", "status_id", "discussing");
      else
        await t.db
          .prepare(
            "UPDATE sets SET config_json = json_set(config_json, '$.statuses[1].in_package', json('false')) WHERE id = 'birthday-party'",
          )
          .run();
    });
    expect(await json(await rebase(1, { scope: "package", expectedId: "A" }, CHAIR, deps({ db: racing })))).toEqual({
      error: "out-of-package",
    });
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("answers 404 for a proposal that is missing or in another set", async () => {
    await behindProposal();
    expect((await rebase(9)).status).toBe(404);
    await addSet(t.db, "other");
    await addMember(t.db, { fingerprint: await fingerprint("elsewhere@example.org", KEY), name: "E", roles: { other: "chair" } });
    expect((await rebase(1, {}, "elsewhere@example.org")).status).toBe(403);
    expect((await rebase(1, { set: "other" }, "elsewhere@example.org")).status).toBe(404);
  });

  it.each([
    ["no expectedRev", { expectedRev: undefined }],
    ["a zero revision", { expectedRev: 0 }],
    ["a bad set", { set: "BIRTHDAY-PARTY" }],
    ["an unknown field", { text: "x" }],
  ])("refuses %s with 400", async (_l, over) => {
    await behindProposal();
    expect((await rebase(1, over as Record<string, unknown>)).status).toBe(400);
    expect(await count("proposal_revisions")).toBe(1);
  });
});

describe("Update on a decided proposal", () => {
  /** #1 recommended at revision 1; then the adopted text moves on (SPEC §5). */
  const recommended = async (next = NEW_BASE) => {
    await seed();
    await t.db
      .prepare("UPDATE sets SET config_json = json_insert(config_json, '$.statuses[#]', json(?)) WHERE id = 'birthday-party'")
      .bind(JSON.stringify({ id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true }))
      .run();
    await propose([await change("bylaws", UNO, BASE)]);
    const decided = await call(
      "/api/status",
      {
        set: "birthday-party",
        number: 1,
        event: "status",
        status: "recommended",
        date: "2026-11-01",
        expectedRev: 1,
        tally: { yes: 5, no: 1, abstain: 0 },
      },
      CHAIR,
    );
    expect(decided.status, await decided.clone().text()).toBe(201);
    await setDocument(t.db, "birthday-party", "bylaws", next);
  };
  const row = () => one("SELECT lock_state, status_id, current_rev FROM proposals WHERE id = 'A'");
  const events = async () => (await t.db.prepare("SELECT * FROM status_events ORDER BY id").all()).results;

  it.each([
    ["the chair", CHAIR],
    ["its author", PAT],
  ])("places the same change on the new text for %s, and leaves the decision on the revision it was taken on", async (_who, email) => {
    await recommended();
    const before = await events();
    expect(before.at(-1)).toMatchObject({ status_id: "recommended", bound_rev: 1 });
    const res = await rebase(1, {}, email);
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await row()).toEqual({ lock_state: "decided", status_id: "recommended", current_rev: 2 });
    expect((await rev("A", 2))["reason"]).toBe("rebase");
    expect(await changesOf("A", 2)).toEqual([{ docId: "bylaws", baseSha: await sha(NEW_BASE), text: UNO.replace("Three.", "Drei.") }]);
    expect(await events()).toEqual(before);
  });

  it("refuses with 409 rebase-conflict, writing nothing, when the new text changed the same passage", async () => {
    await recommended(BASE.replace("One.", "Eins."));
    expect(await json(await rebase(1, {}, CHAIR))).toEqual({ error: "rebase-conflict" });
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("in conflict, is reopened by the chair, returned to drafting, and then edited onto the new text by its author", async () => {
    const next = BASE.replace("One.", "Eins.");
    await recommended(next);
    const onto = [await change("bylaws", next.replace("Eins.", "Uno."), next)];
    expect((await edit(1, onto)).status).toBe(409); // an author's edit never undoes the committee's decision by itself
    const { id } = await one<{ id: number }>("SELECT max(id) AS id FROM status_events");
    const reopen = {
      set: "birthday-party",
      number: 1,
      event: "status",
      reconsidersEventId: id,
      date: "2026-11-02",
      note: "The text changed",
    };
    const reopened = await call("/api/status", reopen, CHAIR);
    expect(reopened.status, await reopened.clone().text()).toBe(201);
    const release = { set: "birthday-party", number: 1, event: "return_to_drafting", date: "2026-11-02", note: "To fit the new text" };
    const released = await call("/api/status", release, CHAIR);
    expect(released.status, await released.clone().text()).toBe(201);
    expect((await edit(1, onto)).status).toBe(201);
  });

  it("does not land once the vote was opened again between the check and the commit", async () => {
    await recommended();
    const racing = afterRead("FROM base_texts", async () => void (await setState("A", "lock_state", "considering")));
    expect(await json(await rebase(1, {}, CHAIR, deps({ db: racing })))).toEqual({ error: "locked" });
    expect(await count("proposal_revisions")).toBe(1);
  });
});

describe("rebase of an amendment", () => {
  const PARENT = UNO;
  const CHILD = PARENT.replace("Two.", "Zwei.");
  /** A by Pat (One. to Uno.), and A.a1 by Lee on A's text (Two. to Zwei.). */
  const stack = async () => {
    await seed();
    await propose([await change("bylaws", PARENT, BASE)]);
    expect((await propose([await change("bylaws", CHILD, PARENT)], { parent: 1 }, LEE)).status).toBe(201);
  };
  const PARENT2 = BASE.replace("One.", "Eins.");

  it("is written on the parent's current text, and records that text's hash as its baseSha", async () => {
    await stack();
    expect((await edit(1, [await change("bylaws", PARENT2, BASE)])).status).toBe(201);
    const res = await rebase(2, {}, LEE);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({ id: "A.a1", revision: 2 });
    expect(await changesOf("A.a1", 2)).toEqual([{ docId: "bylaws", baseSha: await sha(PARENT2), text: PARENT2.replace("Two.", "Zwei.") }]);
    expect((await rev("A.a1", 2))["reason"]).toBe("rebase");
  });

  it("is refused while its parent is behind, and goes through once the parent has been updated", async () => {
    await stack();
    const parentChild = await edit(1, [await change("bylaws", PARENT2, BASE)]);
    expect(parentChild.status).toBe(201);
    await setDocument(t.db, "birthday-party", "bylaws", NEW_BASE); // the parent (and so the child) is now behind the adopted text too
    expect(await json(await rebase(2, {}, LEE))).toEqual({ error: "parent-behind" });
    expect(await count("proposal_revisions")).toBe(3);
    expect((await rebase(1, { expectedRev: 2 })).status).toBe(201);
    expect((await rebase(2, {}, LEE)).status).toBe(201);
    const parentText = (await changesOf("A", 3))[0]!.text;
    expect(await changesOf("A.a1", 2)).toEqual([
      { docId: "bylaws", baseSha: await sha(parentText), text: parentText.replace("Two.", "Zwei.") },
    ]);
  });

  it("accepts a generated amendment ID longer than its seeded parent's 40-character limit", async () => {
    await seed();
    const parent = "A".repeat(40);
    const id = `${parent}.a1`;
    await addProposal(t.db, { id: parent, number: 1, changes: { bylaws: PARENT } });
    await addProposal(t.db, { parent, id, number: 2, changes: { bylaws: CHILD } });
    await addProposal(t.db, { id: parent, number: 1, rev: 2, changes: { bylaws: PARENT2 } });
    expect((await rebase(2, { scope: "all", expectedId: id }, CHAIR)).status).toBe(201);
  });

  it("refuses when adopted text puts the parent behind during a child update", async () => {
    await stack();
    expect((await edit(1, [await change("bylaws", PARENT2, BASE)])).status).toBe(201);
    const racing = afterRead("FROM base_texts", () => setDocument(t.db, "birthday-party", "bylaws", NEW_BASE));
    expect(await json(await rebase(2, {}, LEE, deps({ db: racing })))).toEqual({ error: "parent-behind" });
    expect(await count("proposal_revisions")).toBe(3);
  });

  it("is refused with 409 parent-closed under a withdrawn parent", async () => {
    await stack();
    await edit(1, [await change("bylaws", PARENT2, BASE)]);
    await setState("A", "state", "withdrawn");
    expect(await json(await rebase(2, {}, LEE))).toEqual({ error: "parent-closed" });
  });
});

describe("rebase races", () => {
  /** The text lookup is the last read before the commit (a wrapped statement cannot go into a batch). */
  const LAST_READ = "FROM base_texts";

  it("refuses a recorder who was removed between the check and the commit with 403", async () => {
    await behindProposal();
    const racing = afterRead(
      LAST_READ,
      async () =>
        void (await t.db
          .prepare("DELETE FROM members WHERE fingerprint = ?")
          .bind(await fingerprint(PAT, KEY))
          .run()),
    );
    expect((await rebase(1, {}, PAT, deps({ db: racing }))).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses an admin demoted between the check and the commit", async () => {
    await behindProposal();
    const admin = await fingerprint(LEE, KEY);
    await t.db.prepare("UPDATE members SET admin = 1 WHERE fingerprint = ?").bind(admin).run();
    const racing = afterRead(LAST_READ, () => t.db.prepare("UPDATE members SET admin = 0 WHERE fingerprint = ?").bind(admin).run());
    expect((await rebase(1, {}, LEE, deps({ db: racing }))).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("does not fall back to author permission after a chair is demoted during a bulk update", async () => {
    await behindProposal();
    const author = await fingerprint(PAT, KEY);
    const setRole = (role: string) =>
      t.db.prepare("UPDATE member_roles SET role = ? WHERE set_id = 'birthday-party' AND fingerprint = ?").bind(role, author).run();
    await setRole("chair");
    const racing = afterRead(LAST_READ, () => setRole("member"));
    expect((await rebase(1, { scope: "all", expectedId: "A" }, PAT, deps({ db: racing }))).status).toBe(403);
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses when the proposal was locked between the check and the commit", async () => {
    await behindProposal();
    const racing = afterRead(LAST_READ, async () => void (await setState("A", "lock_state", "considering")));
    expect(await json(await rebase(1, {}, PAT, deps({ db: racing })))).toEqual({ error: "locked" });
    expect(await count("proposal_revisions")).toBe(1);
  });

  it("refuses when the author edited between the check and the commit", async () => {
    await behindProposal();
    const racing = afterRead(
      LAST_READ,
      async () => void (await edit(1, [await change("bylaws", UNO.replace("Three.", "Drei."), NEW_BASE)])),
    );
    expect(await json(await rebase(1, {}, PAT, deps({ db: racing })))).toEqual({ error: "stale-revision" });
    expect(await count("proposal_revisions")).toBe(2);
  });

  it("looks again, and rebases onto the newest text, when the adopted text moved between the check and the commit", async () => {
    await behindProposal();
    let newest = "";
    const racing = afterRead(
      LAST_READ,
      async () => void (newest = await setDocument(t.db, "birthday-party", "bylaws", NEW_BASE.replace("Two.", "Zwei."))),
    );
    const res = await rebase(1, {}, PAT, deps({ db: racing }));
    expect(res.status).toBe(201);
    expect(await changesOf("A", 2)).toEqual([
      { docId: "bylaws", baseSha: newest, text: UNO.replace("Three.", "Drei.").replace("Two.", "Zwei.") },
    ]);
    expect(await count("proposal_revisions")).toBe(2);
  });
});
