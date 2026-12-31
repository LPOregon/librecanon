// POST /api/proposal/<n>/rationale and /rationale/accept, GET /api/report-rationales (SPEC §5 Rationales after passage): a member supplies the
// report explanation of a standing recommendation; the set's chair accepts it for the Report. The voted revision is never touched.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { fingerprint } from "../core/members";
import { addMember, addProposal, addSet, setDocument } from "./seedD1";
import { KEY, NOW, ORIGIN, json, writeKit } from "./testkit";
import { openTestDb, type TestDb } from "./testdb";
import { handleRead } from "./read";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());
const { call, afterRead, deps } = writeKit(() => t.db);

const PAT = "pat@example.org";
const SAM = "sam@example.org";
const CHAIR = "chair@example.org";
const ALT = "alt@example.org";
const ELSEWHERE = "elsewhere@example.org";
const STRANGER = "stranger@example.org";
const BASE = "# Bylaws\n\nOne.\nTwo.\n";
const STATUSES = [
  { id: "discussing", label: "Discussing", applies_to: ["proposal"], default: true },
  { id: "noted", label: "Noted", applies_to: ["proposal"], decided: true },
  { id: "recommended", label: "Recommended", applies_to: ["proposal"], decided: true, in_package: true, roles: ["chair"] },
  { id: "pending", label: "Pending", applies_to: ["amendment"], default: true },
  { id: "adopted", label: "Adopted", applies_to: ["amendment"], decided: true, roles: ["chair"] },
];
const TEMPLATE = [
  { heading: "Justification", role: "rationale", required: true },
  { heading: "Background", role: "rationale" },
  { heading: "Effective date", role: "proviso", required: true },
  { heading: "Notes", role: "notes" },
];
const BODY = [{ heading: "Effective date", text: "On adoption." }];

const seed = async () => {
  await addSet(t.db, "birthday-party", { cycle: "2027", statuses: STATUSES, template: TEMPLATE });
  await setDocument(t.db, "birthday-party", "bylaws", BASE);
  for (const [email, name, role] of [
    [PAT, "Pat Member", "member"],
    [SAM, "Sam Member", "member"],
    [CHAIR, "Chris Chair", "chair"],
    [ALT, "Alex Alternate", "alternate"],
  ] as const) {
    await addMember(t.db, { fingerprint: await fingerprint(email, KEY), name, roles: { "birthday-party": role } });
  }
  await addSet(t.db, "other", { statuses: STATUSES, template: TEMPLATE });
  await addMember(t.db, { fingerprint: await fingerprint(ELSEWHERE, KEY), name: "Elsewhere Chair", roles: { other: "chair" } });
  await addProposal(t.db, { id: "A", number: 1, changes: { bylaws: BASE.replace("One.", "Uno.") }, status: "discussing", sections: BODY });
};
const decide = (status = "recommended") =>
  call(
    "/api/status",
    { set: "birthday-party", number: 1, event: "status", status, expectedRev: 1, tally: { yes: 9, no: 2, abstain: 1 } },
    CHAIR,
  );
/** A seeded set whose proposal #1 stands recommended with its rationale blank; returns that decision's event id. */
const recommended = async () => {
  await seed();
  const res = await decide();
  expect(res.status).toBe(201);
  return (await json(res))["event"] as number;
};
const submit = (decision: number, over: Record<string, unknown> = {}, as = SAM) =>
  call(
    "/api/proposal/1/rationale",
    { set: "birthday-party", decision, revision: 1, heading: "Justification", expected: 0, text: "Spanish reads better.", ...over },
    as,
  );
const accept = (id: number, decision: number, over: Record<string, unknown> = {}, as = CHAIR, d = deps()) =>
  call("/api/proposal/1/rationale/accept", { set: "birthday-party", id, decision, revision: 1, ...over }, as, d);
const read = (as: string, query = "set=birthday-party&number=1") =>
  handleRead(new Request(`${ORIGIN}/api/report-rationales?${query}`, { headers: { "x-email": as } }), deps()) as Promise<Response>;
const one = async <T>(sql: string, ...v: unknown[]) =>
  (await t.db
    .prepare(sql)
    .bind(...v)
    .first<T>())!;
const count = async (table: string) => (await one<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)).n;
const version = async () => (await one<{ v: number }>("SELECT data_version AS v FROM instance_settings")).v;
/** Everything the voted record holds: revisions, lock and status, every status event. A rationale write must leave all of it alone. */
const record = async () => ({
  proposal: await one("SELECT status_id, lock_state, current_rev, state FROM proposals WHERE set_id = 'birthday-party' AND id = 'A'"),
  revisions: (
    await t.db.prepare("SELECT * FROM proposal_revisions WHERE set_id = 'birthday-party' AND proposal_id = 'A' ORDER BY rev").all()
  ).results,
  events: (await t.db.prepare("SELECT * FROM status_events ORDER BY id").all()).results,
});
/** The accept handler's read of the submission: a standalone read, so the wrapper can land a write right after it. */
const ROW_READ = (sql: string) => sql.startsWith("SELECT id, decision_id");
const created = async (res: Response) => {
  expect(res.status).toBe(201);
  return (await json(res))["id"] as number;
};

describe("supplying and accepting a rationale after the vote", () => {
  it("survives an Update of the decided proposal, and one supplied afterwards on what the page is told is accepted", async () => {
    const decision = await recommended();
    const first = await created(await submit(decision));
    expect((await accept(first, decision)).status).toBe(201);
    await setDocument(t.db, "birthday-party", "bylaws", `${BASE}\nThree.\n`);
    expect((await call("/api/proposal/1/rebase", { set: "birthday-party", expectedRev: 1 }, CHAIR)).status).toBe(201);
    const view = await json(await read(CHAIR));
    expect(view).toMatchObject({ decision: String(decision), revision: 1, current: { Justification: String(first) } });
    expect((view["rationales"] as Array<{ state: string }>).map((r) => r.state)).toEqual(["accepted"]);
    const second = await created(await submit(decision, { revision: view["revision"], expected: first, text: "Better still." }));
    expect((await accept(second, decision, { revision: view["revision"] })).status).toBe(201);
  });

  it("stores a second member's text and the chair's acceptance with server attribution, and changes nothing that was voted", async () => {
    const decision = await recommended();
    const before = await record();
    const v0 = await version();
    const id = await created(await submit(decision));
    expect(await one("SELECT * FROM report_rationales WHERE id = ?", id)).toMatchObject({
      set_id: "birthday-party",
      proposal_id: "A",
      decision_id: decision,
      bound_rev: 1,
      heading: "Justification",
      text: "Spanish reads better.",
      submitter_fingerprint: await fingerprint(SAM, KEY),
      submitter_name: "Sam Member",
      submitted_at: NOW,
      previous_accepted_id: null,
      acceptor_fingerprint: null,
      acceptor_name: null,
      accepted_at: null,
    });
    // A third member reads it, pending, before the chair accepts.
    const pending = await json(await read(PAT));
    expect(pending).toMatchObject({
      decision: String(decision),
      revision: 1,
      canSubmit: true,
      canAccept: false,
      rationales: [
        { id: String(id), heading: "Justification", text: "Spanish reads better.", submittedBy: "Sam Member", state: "pending" },
      ],
    });
    expect(JSON.stringify(pending)).not.toContain(await fingerprint(SAM, KEY));
    await created(await accept(id, decision));
    expect(await one("SELECT acceptor_fingerprint, acceptor_name, accepted_at FROM report_rationales WHERE id = ?", id)).toEqual({
      acceptor_fingerprint: await fingerprint(CHAIR, KEY),
      acceptor_name: "Chris Chair",
      accepted_at: NOW,
    });
    expect(await record()).toEqual(before);
    expect(await version()).toBe(v0 + 2);
    expect(await json(await read(CHAIR))).toMatchObject({
      canAccept: true,
      rationales: [{ state: "accepted", acceptedBy: "Chris Chair", acceptedAt: NOW }],
    });
  });

  it("takes neither authorship nor replacement text from the client", async () => {
    const decision = await recommended();
    expect((await submit(decision, { submitter: "Someone Else" })).status).toBe(400);
    const id = await created(await submit(decision));
    expect((await accept(id, decision, { text: "Chair's own words" })).status).toBe(400);
    expect(await count("report_rationales WHERE accepted_at IS NOT NULL")).toBe(0);
  });

  it("refuses blank, oversized, multi-field and malformed requests", async () => {
    const decision = await recommended();
    for (const over of [
      { text: "   " },
      { text: "x".repeat(10_001) },
      { text: "a\u0000b" },
      { heading: "" },
      { decision: "1" },
      { revision: 0 },
      { expected: -1 },
      { set: "BIRTHDAY-PARTY" },
    ]) {
      expect((await submit(decision, over)).status).toBe(400);
    }
    expect(await count("report_rationales")).toBe(0);
  });
});

describe("who may supply, read and accept", () => {
  it("lets anyone with a role in the set supply text, an alternate included (a draft is not a vote); refuses another set's chair and a stranger", async () => {
    const decision = await recommended();
    await created(await submit(decision, {}, PAT));
    await created(await submit(decision, { text: "The chair's draft." }, CHAIR));
    await created(await submit(decision, { text: "A volunteer alternate's draft." }, ALT));
    expect((await submit(decision, {}, ELSEWHERE)).status).toBe(403);
    expect((await submit(decision, {}, STRANGER)).status).toBe(403);
    expect(await count("report_rationales")).toBe(3);
    expect(await json(await read(ALT))).toMatchObject({ canSubmit: true, canAccept: false });
  });

  it("lets only the set's chair accept", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    for (const who of [SAM, PAT, ALT, ELSEWHERE]) expect((await accept(id, decision, {}, who)).status).toBe(403);
    expect(await count("report_rationales WHERE accepted_at IS NOT NULL")).toBe(0);
  });

  it("refuses a chair demoted between the check and the commit (403), writing nothing", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    const demote = async () =>
      void (await t.db
        .prepare("UPDATE member_roles SET role = 'member' WHERE fingerprint = ?")
        .bind(await fingerprint(CHAIR, KEY))
        .run());
    const v0 = await version();
    expect((await accept(id, decision, {}, CHAIR, deps({ db: afterRead(ROW_READ, demote) }))).status).toBe(403);
    expect(await count("report_rationales WHERE accepted_at IS NOT NULL")).toBe(0);
    expect(await version()).toBe(v0);
  });

  it("serves the committee read to any role in the set, privately, and refuses everyone else in every visibility", async () => {
    const decision = await recommended();
    await created(await submit(decision, { text: "SENTINEL-PENDING" }));
    for (const visibility of ["private", "public", "redacted"]) {
      await t.db.prepare("UPDATE instance_settings SET visibility = ?").bind(visibility).run();
      const ok = await read(ALT);
      expect(ok.status).toBe(200);
      expect(ok.headers.get("cache-control")).toBe("private, no-store");
      for (const who of [ELSEWHERE, STRANGER]) {
        const res = await read(who);
        expect(res.status).toBe(403);
        expect(await res.text()).not.toContain("SENTINEL");
      }
    }
    const anonymous = (await handleRead(
      new Request(`${ORIGIN}/api/report-rationales?set=birthday-party&number=1`),
      deps({ verify: async () => new Response(null, { status: 401 }) }),
    )) as Response;
    expect(anonymous.status).toBe(401);
    expect((await read(PAT, "set=birthday-party&number=99")).status).toBe(404);
    expect((await read(PAT, "set=birthday-party")).status).toBe(400);
    expect((await read(PAT, "set=birthday-party&number=1&extra=1")).status).toBe(400);
  });
});

describe("what a rationale may be written for", () => {
  it("refuses a proposal still under consideration, one decided outside the package, and the wrong set", async () => {
    await seed();
    expect(await json(await submit(1))).toEqual({ error: "not-decided" });
    const res = await decide("noted");
    expect(res.status).toBe(201);
    const id = (await json(res))["event"] as number;
    expect(await json(await submit(id))).toEqual({ error: "not-recommended" });
    expect(
      (
        await call(
          "/api/proposal/1/rationale",
          { set: "other", decision: id, revision: 1, heading: "Justification", expected: 0, text: "x" },
          ELSEWHERE,
        )
      ).status,
    ).toBe(404);
    expect(await count("report_rationales")).toBe(0);
  });

  it("refuses an amendment: its report explanation is its parent's", async () => {
    const decision = await recommended();
    await addProposal(t.db, { id: "A.a", number: 2, parent: "A", changes: { bylaws: BASE.replace("Two.", "Dos.") }, status: "pending" });
    expect(
      (
        await call(
          "/api/proposal/2/rationale",
          { set: "birthday-party", decision, revision: 1, heading: "Justification", expected: 0, text: "x" },
          SAM,
        )
      ).status,
    ).toBe(400);
  });

  it("refuses a declared minority report: the Report keeps the words its signers signed", async () => {
    const decision = await recommended();
    await addProposal(t.db, {
      id: "B",
      number: 2,
      changes: { bylaws: BASE.replace("Two.", "Dos.") },
      status: "discussing",
      minorityReport: { for: "A" },
    });
    await t.db
      .prepare(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, tally_json, created_at) VALUES ('birthday-party', 'B', 'recommended', 'status', 1, 'x', '{\"yes\":3,\"no\":0,\"abstain\":0}', ?)",
      )
      .bind(NOW)
      .run();
    await t.db.prepare("UPDATE proposals SET status_id = 'recommended', lock_state = 'decided' WHERE id = 'B'").run();
    const minority = (await one<{ id: number }>("SELECT MAX(id) AS id FROM status_events")).id;
    expect(
      await json(
        await call(
          "/api/proposal/2/rationale",
          { set: "birthday-party", decision: minority, revision: 1, heading: "Justification", expected: 0, text: "x" },
          SAM,
        ),
      ),
    ).toEqual({ error: "minority-report" });
    void decision;
  });

  it("stops offering or counting a rationale once the proposal is declared a minority report", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    await created(await accept(id, decision));
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: BASE.replace("Two.", "Dos.") }, status: "discussing" });
    await t.db
      .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'B', ?)")
      .bind(NOW)
      .run();
    expect(await json(await read(PAT))).toMatchObject({
      decision: null,
      canSubmit: false,
      canAccept: false,
      rationales: [{ state: "superseded" }],
    });
  });

  it("refuses whole an acceptance when the proposal is declared a minority report between its check and its commit", async () => {
    const decision = await recommended();
    await addProposal(t.db, { id: "B", number: 2, changes: { bylaws: BASE.replace("Two.", "Dos.") }, status: "discussing" });
    const id = await created(await submit(decision));
    const declare = () =>
      t.db
        .prepare("INSERT INTO minority_reports (set_id, proposal_id, for_id, created_at) VALUES ('birthday-party', 'A', 'B', ?)")
        .bind(NOW)
        .run();
    const res = await accept(id, decision, {}, CHAIR, deps({ db: afterRead(ROW_READ, declare) }));
    expect(await json(res)).toEqual({ error: "minority-report" });
    expect(await count("report_rationales WHERE accepted_at IS NOT NULL")).toBe(0);
  });

  it("targets only a configured rationale heading, never the proviso, notes or an unknown heading", async () => {
    const decision = await recommended();
    for (const heading of ["Effective date", "Notes", "Problems", "justification"])
      expect(await json(await submit(decision, { heading }))).toEqual({ error: "not-rationale" });
    await created(await submit(decision, { heading: "Background" }));
  });

  it("binds to the standing decision and the revision it voted", async () => {
    const decision = await recommended();
    expect(await json(await submit(decision + 100))).toEqual({ error: "stale-decision" });
    expect(await json(await submit(decision, { revision: 2 }))).toEqual({ error: "stale-voted-revision" });
  });
});

describe("stale and competing requests", () => {
  it("needs a fresh submission and acceptance after reconsideration and a new decision, even for the same words", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    await created(await accept(id, decision));
    const pending = await created(await submit(decision, { expected: id, text: "A correction." }));
    expect(
      (
        await call(
          "/api/status",
          { set: "birthday-party", number: 1, event: "status", reconsidersEventId: decision, note: "Moved and carried" },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    // Reconsidered: nothing may be supplied or accepted until the committee decides again.
    expect(await json(await accept(pending, decision))).toEqual({ error: "not-decided" });
    expect(await json(await submit(decision, { expected: id }))).toEqual({ error: "not-decided" });
    const again = (await json(await decide()))["event"] as number;
    expect(await json(await accept(pending, again))).toEqual({ error: "stale-decision" });
    expect(await json(await accept(pending, decision))).toEqual({ error: "stale-decision" });
    expect(await json(await read(PAT))).toMatchObject({
      decision: String(again),
      rationales: [{ state: "superseded" }, { state: "stale" }],
    });
    // The same words are supplied again for the new decision, starting a fresh chain.
    const fresh = await created(await submit(again));
    await created(await accept(fresh, again));
    expect(await count("report_rationales WHERE accepted_at IS NOT NULL")).toBe(2);
  });

  it("lets exactly one of two competing corrections win, and marks the loser stale", async () => {
    const decision = await recommended();
    const first = await created(await submit(decision));
    await created(await accept(first, decision));
    const a = await created(await submit(decision, { expected: first, text: "Correction A." }));
    const b = await created(await submit(decision, { expected: first, text: "Correction B." }, PAT));
    const [ra, rb] = await Promise.all([accept(a, decision), accept(b, decision)]);
    expect([ra.status, rb.status].sort()).toEqual([201, 409]);
    expect(await count("report_rationales WHERE accepted_at IS NOT NULL")).toBe(2);
    const states = (await json(await read(PAT)))["rationales"] as Array<{ id: string; state: string }>;
    expect(states.map((r) => r.state).sort()).toEqual(["accepted", "stale", "superseded"]);
  });

  it("refuses a correction submitted against an acceptance that is no longer current, and a double acceptance", async () => {
    const decision = await recommended();
    const first = await created(await submit(decision));
    expect(await json(await submit(decision, { expected: 99 }))).toEqual({ error: "stale-rationale" });
    await created(await accept(first, decision));
    expect(await json(await accept(first, decision))).toEqual({ error: "already-accepted" });
    expect(await json(await submit(decision))).toEqual({ error: "stale-rationale" }); // expected 0, but one is accepted now
  });

  it("refuses whole an acceptance when a reconsideration lands between its check and its commit", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    const reconsider = () =>
      call(
        "/api/status",
        { set: "birthday-party", number: 1, event: "status", reconsidersEventId: decision, note: "Moved and carried" },
        CHAIR,
      );
    const v = await version();
    const res = await accept(id, decision, {}, CHAIR, deps({ db: afterRead(ROW_READ, reconsider) }));
    expect(res.status).toBe(409);
    expect(await count("report_rationales WHERE accepted_at IS NOT NULL")).toBe(0);
    expect(await version()).toBe(v + 1); // the reconsideration's own bump only
  });

  it("does not let a placement vote or a comment elsewhere spoil an acceptance", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    expect(
      (
        await call(
          "/api/proposal/1/placement",
          {
            set: "birthday-party",
            decision,
            expectedRev: 1,
            expected: 0,
            question: "Reserve?",
            placement: "reserve",
            carried: true,
            tally: { yes: 7, no: 2, abstain: 0 },
          },
          CHAIR,
        )
      ).status,
    ).toBe(201);
    await created(await accept(id, decision));
  });

  it("keeps an accepted rationale, and accepts one more, after the chair gives the decided proposal to another member", async () => {
    const decision = await recommended();
    const first = await created(await submit(decision));
    await created(await accept(first, decision));
    const to = await one<{ id: number }>("SELECT rowid AS id FROM members WHERE name = 'Sam Member'");
    expect((await call("/api/proposal/1/assign", { set: "birthday-party", to: to.id }, CHAIR)).status).toBe(201);
    expect(await json(await read(CHAIR))).toMatchObject({ decision: String(decision), current: { Justification: String(first) } });
    const second = await created(await submit(decision, { expected: first, text: "Better still." }));
    await created(await accept(second, decision));
  });

  it("refuses an acceptance whose heading the set no longer designates as rationale", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    await t.db
      .prepare("UPDATE sets SET config_json = json_set(config_json, '$.template[0].heading', 'Reasons') WHERE id = 'birthday-party'")
      .run();
    expect(await json(await accept(id, decision))).toEqual({ error: "not-rationale" });
    expect(await json(await read(PAT))).toMatchObject({ rationales: [{ state: "stale" }] });
  });
});

it("replaces the same person's waiting submission, and leaves others' and accepted ones", async () => {
  const decision = await recommended();
  const first = await created(await submit(decision));
  const other = await created(await submit(decision, { text: "Pat's words." }, PAT));
  const second = await created(await submit(decision, { text: "Better words." }));
  const left = await t.db.prepare("SELECT id, text FROM report_rationales ORDER BY id").all();
  expect(left.results).toEqual([
    { id: other, text: "Pat's words." },
    { id: second, text: "Better words." },
  ]);
  expect((await accept(first, decision)).status).toBe(404);
  expect((await accept(second, decision)).status).toBe(201);
  await created(await submit(decision, { text: "Third.", expected: second }));
  expect(await count("report_rationales")).toBe(3);
});

describe("declining a waiting report text", () => {
  const decline = (id: number, decision: number, over: Record<string, unknown> = {}, as = CHAIR, d = deps()) =>
    call("/api/proposal/1/rationale/decline", { set: "birthday-party", id, decision, revision: 1, ...over }, as, d);
  const states = async (as: string) =>
    ((await json(await read(as)))["rationales"] as Array<Record<string, unknown>>).map((r) => [
      r["state"],
      r["declinedBy"],
      r["declinedAt"],
    ]);
  const refusal = async (res: Response) => [res.status, (await json(res))["error"]];
  const row = (id: number) => one("SELECT * FROM report_rationales WHERE id = ?", id);
  const activity = async (as: string) =>
    json(
      (await handleRead(new Request(`${ORIGIN}/api/passage-ideas/activity?set=birthday-party&numbers=1`, { headers: { "x-email": as } }), {
        ...deps(),
        verify: async (r) => ({ email: r.headers.get("x-email")! }),
      }))!,
    );

  it("lets only the set's chair decline, and keeps who and when, changing nothing that was voted or published", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    for (const who of [SAM, PAT, ALT, ELSEWHERE, STRANGER]) expect((await decline(id, decision, {}, who)).status).toBe(403);
    expect(await row(id)).toMatchObject({ declined_at: null, decliner_name: null, decliner_fingerprint: null });
    const before = await record();
    const v0 = await version();
    expect(await created(await decline(id, decision))).toBe(id);
    expect(await row(id)).toMatchObject({
      declined_at: NOW,
      decliner_name: "Chris Chair",
      decliner_fingerprint: await fingerprint(CHAIR, KEY),
      accepted_at: null,
    });
    expect(await version()).toBe(v0 + 1);
    expect(await record()).toEqual(before);
    for (const who of [SAM, PAT, ALT, CHAIR]) expect(await states(who)).toEqual([["declined", "Chris Chair", NOW]]);
  });

  it("refuses a second decline, an acceptance of a declined one, a decline of an accepted one, and a row that is gone", async () => {
    const decision = await recommended();
    const first = await created(await submit(decision));
    await created(await decline(first, decision));
    expect(await refusal(await decline(first, decision))).toEqual([409, "already-declined"]);
    expect(await refusal(await accept(first, decision))).toEqual([409, "already-declined"]);
    const second = await created(await submit(decision, { text: "Another." }, PAT));
    await created(await accept(second, decision));
    expect(await refusal(await decline(second, decision))).toEqual([409, "already-accepted"]);
    expect(await refusal(await decline(9999, decision))).toEqual([404, "not-found"]);
    expect((await decline(first, decision, { text: "x" })).status).toBe(400);
    expect((await decline(first, decision, { id: "1" })).status).toBe(400);
  });

  it("makes the same decision and revision checks as accept", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    expect(await refusal(await decline(id, decision + 100))).toEqual([409, "stale-decision"]);
    expect(await refusal(await decline(id, decision, { revision: 2 }))).toEqual([409, "stale-voted-revision"]);
    expect(await row(id)).toMatchObject({ declined_at: null });
  });

  it("lets one of an acceptance and a decline that race win, and refuses the other", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    // The accept has read the row and not yet written when the decline lands.
    const res = await accept(id, decision, {}, CHAIR, deps({ db: afterRead(ROW_READ, async () => void (await decline(id, decision))) }));
    expect(await refusal(res)).toEqual([409, "already-declined"]);
    expect(await row(id)).toMatchObject({ accepted_at: null, declined_at: NOW });

    const other = await created(await submit(decision, {}, PAT));
    const lost = await decline(
      other,
      decision,
      {},
      CHAIR,
      deps({ db: afterRead(ROW_READ, async () => void (await accept(other, decision))) }),
    );
    expect(await refusal(lost)).toEqual([409, "already-accepted"]);
    expect(await row(other)).toMatchObject({ accepted_at: NOW, declined_at: null });
  });

  it("refuses a chair demoted between the check and the commit, writing nothing", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    const demote = async () => void (await t.db.prepare("UPDATE member_roles SET role = 'member' WHERE role = 'chair'").run());
    expect((await decline(id, decision, {}, CHAIR, deps({ db: afterRead(ROW_READ, demote) }))).status).toBe(403);
    expect(await row(id)).toMatchObject({ declined_at: null });
  });

  it("lets the writer send again, which clears the declined one", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    await created(await decline(id, decision));
    const again = await created(await submit(decision, { text: "Shorter." }));
    expect(await count("report_rationales")).toBe(1);
    expect((await accept(again, decision)).status).toBe(201);
  });

  it("tells the chair no more of it, and its writer alone that it was declined", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    expect(await activity(CHAIR)).toMatchObject({ reportText: [{ proposal: "A", decision }], reportTextDeclined: [] });
    await created(await decline(id, decision));
    expect(await activity(CHAIR)).toMatchObject({ reportText: [], reportTextDeclined: [] });
    expect((await activity(SAM))["reportTextDeclined"]).toEqual([{ proposal: "A", decision, id }]);
    for (const who of [PAT, ALT]) {
      const told = await activity(who);
      expect(told["reportTextDeclined"]).toEqual([]);
      expect(told).not.toHaveProperty("reportText");
    }
    expect(await activity(ELSEWHERE)).toEqual({ error: "forbidden" });
    // The chair knows what they declined of their own.
    const own = await created(await submit(decision, {}, CHAIR));
    await created(await decline(own, decision));
    expect((await activity(CHAIR))["reportTextDeclined"]).toEqual([]);
  });

  it("says nothing of declined text for a heading the template no longer has", async () => {
    const decision = await recommended();
    const id = await created(await submit(decision));
    await created(await decline(id, decision));
    await t.db
      .prepare("UPDATE sets SET config_json = json_set(config_json, '$.template', json(?)) WHERE id = 'birthday-party'")
      .bind(JSON.stringify(TEMPLATE.filter((h) => h.heading !== "Justification")))
      .run();
    expect((await activity(SAM))["reportTextDeclined"]).toEqual([]);
  });
});
