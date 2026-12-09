// A proposal carried forward as passed first (SPEC §5; §19): its wording is what one convention adopted, so no write may change it.
// Edit, agreed wording, an accepted wording suggestion, an amendment to it and a fold into it are each refused (409 passed-first) and write
// nothing, also when it became passed-first after the handler's checks; Update onto a new published text stays allowed.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { sha256Hex as sha } from "../core/hash";
import { addMember, addProposal, addStatusEvent } from "./seedD1";
import { KEY, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());

const ROOT = "root@example.org";
const PAT = "pat@example.org";
const LEE = "lee@example.org";
const CHAIR = "chair@example.org";
const { call, deps, afterRead } = writeKit(() => t.db);

const MINI = `v: 2
id: mini
name: Mini Committee
short: MC
cycle: "2029"
documents:
  - { id: bylaws, file: bylaws.md, title: Mini Bylaws }
statuses:
  - { id: discussing, label: Discussing, applies_to: [proposal], default: true }
  - { id: ratify, label: To ratify, applies_to: [proposal], decided: true, in_package: true }
  - { id: pending, label: Pending, applies_to: [amendment], default: true }
  - { id: adopted, label: Adopted, applies_to: [amendment], decided: true, enables_fold: true }
`;
const TEXT = "# Mini Bylaws\n\nOne.\nTwo.\nThree.\nFour.\nFive.\n";
const A_TEXT = TEXT.replace("One.", "Uno.");
const B_TEXT = TEXT.replace("Three.", "Tres.");

const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const revisions = async () => (await one<{ n: number }>("SELECT count(*) AS n FROM proposal_revisions")).n;
const proposals = async () => (await one<{ n: number }>("SELECT count(*) AS n FROM proposals")).n;
const markPassedFirst = (id: string) =>
  t.db.prepare("UPDATE proposals SET passed_first = '2027' WHERE set_id = 'mini' AND id = ?").bind(id).run();
const refusal = async (res: Response) => [res.status, (await json(res))["error"]];

/** A carried as passed first and B an ordinary proposal, both Pat's drafts; A.a1 and B.a1 adopted amendments of them. */
beforeEach(async () => {
  await t.reset();
  for (const [email, name, admin, role] of [
    [ROOT, "Ruth Root", true, null],
    [PAT, "Pat Member", false, "member"],
    [LEE, "Lee Peer", false, "member"],
    [CHAIR, "Chris Chair", false, "chair"],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, admin, ...(role && { roles: {} }) });
  }
  expect((await call("/api/admin/import-set", { config: MINI, files: { "bylaws.md": TEXT } }, ROOT)).status).toBe(201);
  for (const [email, role] of [
    [PAT, "member"],
    [LEE, "member"],
    [CHAIR, "chair"],
  ] as const)
    await t.db
      .prepare("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'mini', ?)")
      .bind(await fingerprint(email, KEY), role)
      .run();
  await addProposal(t.db, { set: "mini", id: "A", number: 1, changes: { bylaws: A_TEXT }, status: "discussing", author: "Pat Member" });
  await addProposal(t.db, { set: "mini", id: "B", number: 2, changes: { bylaws: B_TEXT }, status: "discussing", author: "Pat Member" });
  await t.db
    .prepare("UPDATE proposals SET proposer_fingerprint = ? WHERE id IN ('A', 'B')")
    .bind(await fingerprint(PAT, KEY))
    .run();
  await markPassedFirst("A");
});

const draft = async (text: string) => ({ title: "Changed", sections: [], changes: [{ doc: "bylaws", baseSha: await sha(TEXT), text }] });
const edit = async (number: number, d = deps()) =>
  call(`/api/proposal/${number}/edit`, { set: "mini", expectedRev: 1, ...(await draft(TEXT.replace("Two.", "Deux."))) }, PAT, d);
const agree = async (number: number, d = deps()) =>
  call(
    `/api/proposal/${number}/agree`,
    { set: "mini", expectedRev: 1, changes: [{ doc: "bylaws", baseSha: await sha(TEXT), text: TEXT.replace("Two.", "Deux.") }] },
    CHAIR,
    d,
  );
const amend = async (number: number, base: string, d = deps()) =>
  call(
    "/api/propose",
    {
      set: "mini",
      parent: number,
      title: "Amend it",
      sections: [],
      changes: [{ doc: "bylaws", baseSha: await sha(base), text: base.replace("Five.", "Cinco.") }],
    },
    PAT,
    d,
  );

describe("a passed-first proposal's wording cannot change", () => {
  it("edit: refused (409 passed-first) and nothing written; an ordinary draft is edited", async () => {
    const before = await revisions();
    expect(await refusal(await edit(1))).toEqual([409, "passed-first"]);
    expect(await revisions()).toBe(before);
    expect((await edit(2)).status).toBe(201);
  });

  it("edit: one marked passed-first after the checks is still refused", async () => {
    const before = await revisions();
    const raced = afterRead("p.proposer_fingerprint, p.state", () => markPassedFirst("B"));
    expect(await refusal(await edit(2, deps({ db: raced })))).toEqual([409, "passed-first"]);
    expect(await revisions()).toBe(before);
  });

  it("agreed wording: refused for the chair too, and nothing written; an ordinary proposal takes it", async () => {
    const before = await revisions();
    expect(await refusal(await agree(1))).toEqual([409, "passed-first"]);
    expect(await revisions()).toBe(before);
    expect((await agree(2)).status).toBe(201);
  });

  it("agreed wording: one marked passed-first after the checks is still refused", async () => {
    const before = await revisions();
    const raced = afterRead("p.status_id, p.state, p.lock_state, p.current_rev, p.passed_first", () => markPassedFirst("B"));
    expect(await refusal(await agree(2, deps({ db: raced })))).toEqual([409, "passed-first"]);
    expect(await revisions()).toBe(before);
  });

  it("an amendment to it: refused and nothing written; an ordinary proposal takes one", async () => {
    const before = await proposals();
    expect(await refusal(await amend(1, A_TEXT))).toEqual([409, "passed-first"]);
    expect(await proposals()).toBe(before);
    expect((await amend(2, B_TEXT)).status).toBe(201);
  });

  it("an amendment to one marked passed-first after the checks is still refused", async () => {
    const before = await proposals();
    const raced = afterRead("SELECT id, state", () => markPassedFirst("B"));
    expect(await refusal(await amend(2, B_TEXT, deps({ db: raced })))).toEqual([409, "passed-first"]);
    expect(await proposals()).toBe(before);
  });

  describe("wording suggestions", () => {
    const FIRST = "82468298-f890-4fd7-9b51-52c97dab8abc";
    const SECOND = "82468298-f890-4fd7-9b51-52c97dab8abd";
    const suggest = async (id: string, number: number, text: string) =>
      call(
        "/api/wording-suggestions",
        {
          set: "mini",
          target: { number },
          suggestionId: id,
          sourceRev: 1,
          range: { docId: "bylaws", sha: await sha(text), start: 3, end: 4 },
          replacement: "Zwei.",
        },
        LEE,
      );
    const review = (id: string, action: string, d = deps()) =>
      call(`/api/wording-suggestions/${id}/review`, { set: "mini", expectedRev: 1, action }, PAT, d);

    it("none is taken on it; one made before is refused on accept and writes nothing, and may be dismissed; on an ordinary draft it is accepted", async () => {
      expect(await refusal(await suggest(FIRST, 1, A_TEXT))).toEqual([409, "passed-first"]);
      expect((await suggest(FIRST, 2, B_TEXT)).status).toBe(201);
      await markPassedFirst("B");
      const before = await revisions();
      expect(await refusal(await review(FIRST, "accept"))).toEqual([409, "passed-first"]);
      expect(await revisions()).toBe(before);
      expect((await review(FIRST, "dismiss")).status).toBe(201);
      await t.db.prepare("UPDATE proposals SET passed_first = NULL WHERE id = 'B'").run();
      expect((await suggest(SECOND, 2, B_TEXT)).status).toBe(201);
      expect((await review(SECOND, "accept")).status).toBe(201);
    });

    it("accepting one on a proposal marked passed-first after the checks is still refused", async () => {
      expect((await suggest(SECOND, 2, B_TEXT)).status).toBe(201);
      const before = await revisions();
      const raced = afterRead("LEFT JOIN status_events pe", () => markPassedFirst("B"));
      // A suggestion review that lost a race says only that something changed (its shared finish); the next try gives the reason.
      expect((await review(SECOND, "accept", deps({ db: raced }))).status).toBe(409);
      expect(await refusal(await review(SECOND, "accept"))).toEqual([409, "passed-first"]);
      expect(await revisions()).toBe(before);
    });
  });

  describe("fold", () => {
    beforeEach(async () => {
      for (const [id, number, parent, base] of [
        ["A.a1", 3, "A", A_TEXT],
        ["B.a1", 4, "B", B_TEXT],
      ] as const) {
        await addProposal(t.db, {
          set: "mini",
          id,
          number,
          parent,
          changes: { bylaws: base.replace("Five.", "Fünf.") },
          status: "adopted",
          lock: "decided",
        });
        await addStatusEvent(t.db, { set: "mini", proposal: id, status: "adopted", boundRev: 1 });
      }
    });
    const fold = (number: number, d = deps()) => call(`/api/proposal/${number}/fold`, { set: "mini", expectedRev: 1 }, CHAIR, d);

    it("into it: refused and nothing written; into an ordinary proposal it folds", async () => {
      const before = await revisions();
      expect(await refusal(await fold(3))).toEqual([409, "passed-first"]);
      expect(await revisions()).toBe(before);
      expect((await fold(4)).status).toBe(201);
    });

    it("into one marked passed-first after the checks: still refused", async () => {
      const before = await revisions();
      const raced = afterRead(
        (sql) => sql.includes("r.title") && sql.includes("p.id = ?"),
        () => markPassedFirst("B"),
      );
      expect(await refusal(await fold(4, deps({ db: raced })))).toEqual([409, "passed-first"]);
      expect(await revisions()).toBe(before);
    });
  });

  const publish = async () => {
    const published = TEXT.replace("Four.", "Vier.");
    expect(
      (await call("/api/admin/import-document", { set: "mini", doc: "bylaws", expectedSha: await sha(TEXT), text: published }, ROOT))
        .status,
    ).toBe(201);
  };

  it("Update is refused while a passed-first item is under consideration: only a decided or draft one is updated", async () => {
    await t.db.prepare("UPDATE proposals SET lock_state = 'considering' WHERE id = 'A'").run();
    await publish();
    expect(await refusal(await call("/api/proposal/1/rebase", { set: "mini", expectedRev: 1 }, CHAIR))).toEqual([409, "locked"]);
  });

  it("Update on a decided item that stopped being passed-first after the checks is refused and writes nothing", async () => {
    await t.db.prepare("UPDATE proposals SET status_id = 'ratify', lock_state = 'decided' WHERE id = 'A'").run();
    await publish();
    const before = await revisions();
    const raced = afterRead("p.proposer_fingerprint, p.state, p.lock_state", () =>
      t.db.prepare("UPDATE proposals SET passed_first = NULL WHERE id = 'A'").run(),
    );
    expect(await refusal(await call("/api/proposal/1/rebase", { set: "mini", expectedRev: 1 }, CHAIR, deps({ db: raced })))).toEqual([
      409,
      "locked",
    ]);
    expect(await revisions()).toBe(before);
  });

  it("a reconsidered passed-first decision returned to drafting still takes no wording change", async () => {
    await t.db.prepare("UPDATE proposals SET status_id = 'ratify', lock_state = 'decided' WHERE id = 'A'").run();
    await addStatusEvent(t.db, { set: "mini", proposal: "A", status: "ratify", boundRev: 1 });
    const decision = (await one<{ id: number }>("SELECT id FROM status_events WHERE proposal_id = 'A'")).id;
    const reconsidered = await call(
      "/api/status",
      { set: "mini", number: 1, event: "status", reconsidersEventId: decision, note: "Moved and carried" },
      CHAIR,
    );
    expect(reconsidered.status, await reconsidered.clone().text()).toBe(201);
    const released = await call(
      "/api/status",
      { set: "mini", number: 1, event: "return_to_drafting", note: "Agreed at the meeting" },
      CHAIR,
    );
    expect(released.status, await released.clone().text()).toBe(201);
    expect(await one("SELECT lock_state FROM proposals WHERE id = 'A'")).toEqual({ lock_state: "draft" });
    expect(await refusal(await edit(1))).toEqual([409, "passed-first"]);
  });

  it("re-filing a passed-first item opens a new first-passage proposal citing it; only a passed-first item is re-filed", async () => {
    const refile = async (refiledFrom: unknown, over: Record<string, unknown> = {}) =>
      call(
        "/api/propose",
        {
          set: "mini",
          refiledFrom,
          title: "Spanish one, again",
          sections: [],
          changes: [{ doc: "bylaws", baseSha: await sha(TEXT), text: A_TEXT }],
          ...over,
        },
        PAT,
      );
    const res = await refile(1);
    expect(res.status, await res.clone().text()).toBe(201);
    const { id } = await json(res);
    expect(
      await one(
        "SELECT r.origin_text AS o, p.parent_id AS parent, p.passed_first AS pf FROM proposals p JOIN proposal_revisions r ON r.proposal_id = p.id AND r.rev = 1 WHERE p.id = ?",
        id,
      ),
    ).toEqual({ o: "Re-filed from #1 (A)", parent: null, pf: null });
    expect((await refile(2)).status).toBe(400);
    expect((await refile(99)).status).toBe(404);
    expect((await refile("1")).status).toBe(400);
    expect((await refile(1, { parent: 2 })).status).toBe(400);
    expect(
      (await refile(1, { suggestionOffer: { suggestionId: "82468298-f890-4fd7-9b51-52c97dab8abc", expectedRev: 1, range: {} } })).status,
    ).toBe(400);
  });

  it("Update onto a new published text stays allowed, also once it is decided as passed first", async () => {
    await t.db.prepare("UPDATE proposals SET status_id = 'ratify', lock_state = 'decided' WHERE id = 'A'").run();
    await addStatusEvent(t.db, { set: "mini", proposal: "A", status: "ratify", boundRev: 1 });
    const published = TEXT.replace("Four.", "Vier.");
    expect(
      (await call("/api/admin/import-document", { set: "mini", doc: "bylaws", expectedSha: await sha(TEXT), text: published }, ROOT))
        .status,
    ).toBe(201);
    const res = await call("/api/proposal/1/rebase", { set: "mini", expectedRev: 1 }, CHAIR);
    expect(res.status, await res.clone().text()).toBe(201);
    const rev = await one<{ reason: string; changes_json: string }>(
      "SELECT reason, changes_json FROM proposal_revisions WHERE proposal_id = 'A' AND rev = 2",
    );
    expect(rev.reason).toBe("rebase");
    expect(JSON.parse(rev.changes_json)).toEqual([
      { docId: "bylaws", baseSha: await sha(published), text: published.replace("One.", "Uno.") },
    ]);
    // An ordinary decided proposal is still refused: only a passed-first item is updated while decided.
    await t.db.prepare("UPDATE proposals SET status_id = 'ratify', lock_state = 'decided' WHERE id = 'B'").run();
    expect(await refusal(await call("/api/proposal/2/rebase", { set: "mini", expectedRev: 1 }, CHAIR))).toEqual([409, "locked"]);
  });
});
