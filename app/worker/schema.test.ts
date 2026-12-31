// The D1 schema (SPEC §7, "D1 schema") against a real local D1: no SQL mocks.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EVENT_KINDS } from "../core/deriveState";
import { openTestDb, type TestDb } from "./testdb";

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(() => t.dispose());
beforeEach(() => t.reset());

const now = "2026-11-16T00:00:00Z";
const run = (sql: string, ...v: unknown[]) =>
  t.db
    .prepare(sql)
    .bind(...v)
    .run();
const rejects = async (p: Promise<unknown>) =>
  expect(
    await p.then(
      () => "accepted",
      (e: Error) => String(e.message),
    ),
  ).toMatch(/constraint failed|CHECK|FOREIGN|UNIQUE|NOT NULL/i);

const set = (id = "birthday-party") => run("INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES (?, 0, '{}', ?)", id, now);
const revision = (id: string, rev = 1) =>
  t.db
    .prepare(
      "INSERT INTO proposal_revisions (set_id, proposal_id, rev, editor_name, reason, title, sections_json, blanks_json, alternatives_json, changes_json, created_at) VALUES ('birthday-party', ?, ?, 'x', 'seed', 't', '[]', '{}', '[]', '[]', ?)",
    )
    .bind(id, rev, now);
/** A proposal and its first revision commit together: proposals.current_rev must name a revision at commit. */
const proposal = (id = "A", number = 1, extra: Record<string, unknown> = {}) =>
  t.db.batch([
    t.db
      .prepare(
        "INSERT INTO proposals (set_id, id, number, cycle, parent_id, proposer_name, status_id, state, lock_state, current_rev, created_at, updated_at) VALUES ('birthday-party', ?, ?, '2027', ?, 'Seed import', 'proposed', ?, ?, ?, ?, ?)",
      )
      .bind(
        id,
        number,
        extra["parent_id"] ?? null,
        extra["state"] ?? "open",
        extra["lock_state"] ?? "draft",
        extra["current_rev"] ?? 1,
        now,
        now,
      ),
    revision(id),
  ]);

describe("schema.sql", () => {
  it("creates the tables of the spec, all STRICT", async () => {
    const { results } = await t.db.prepare("PRAGMA table_list").all<{ name: string; strict: number }>();
    const mine = results
      .filter((r) => !r.name.startsWith("sqlite_") && !r.name.startsWith("_cf_"))
      .sort((a, b) => a.name.localeCompare(b.name));
    expect(mine.map((r) => r.name)).toEqual([
      "audit_log",
      "base_texts",
      "comments",
      "documents",
      "editions",
      "instance_settings",
      "meeting_now",
      "member_roles",
      "members",
      "minority_reports",
      "minority_signers",
      "passage_ideas",
      "passage_suggestions",
      "proposal_revisions",
      "proposals",
      "rankings",
      "report_rationales",
      "review_settings",
      "review_usage",
      "reviews",
      "schema_steps",
      "sets",
      "sign_in_state",
      "snapshot_body",
      "snapshot_edits",
      "snapshot_paths",
      "status_events",
      "update_status",
    ]);
    expect(mine.filter((r) => !r.strict)).toEqual([]);
  });

  describe("schema_steps and update_status", () => {
    it("holds each step once", async () => {
      await run("INSERT INTO schema_steps (id, applied_at) VALUES ('0001-a', ?)", now);
      await rejects(run("INSERT INTO schema_steps (id, applied_at) VALUES ('0001-a', ?)", now));
    });
    it("holds one update_status row with one of the three notices, or none", async () => {
      await rejects(run("INSERT INTO update_status (id, notice, at) VALUES (2, 'failing', ?)", now));
      await rejects(run("INSERT INTO update_status (id, notice, at) VALUES (1, 'broken', ?)", now));
      await run("INSERT INTO update_status (id, notice, at) VALUES (1, NULL, ?)", now);
      await run("UPDATE update_status SET notice = 'reinstall', version = 'v1.0.0'");
      await rejects(run("UPDATE update_status SET at = NULL"));
    });
  });

  describe("instance_settings", () => {
    it("starts as the one default row: private, data_version 1", async () => {
      const { results } = await t.db.prepare("SELECT id, visibility, easter_eggs, data_version FROM instance_settings").all();
      expect(results).toEqual([{ id: 1, visibility: "private", easter_eggs: 1, data_version: 1 }]);
    });
    it("never holds a second row", async () => {
      await rejects(run("INSERT INTO instance_settings (id, updated_at) VALUES (2, ?)", now));
      await rejects(run("INSERT INTO instance_settings (id, updated_at) VALUES (1, ?)", now));
    });
    it("accepts only the three visibilities", async () => {
      await rejects(run("UPDATE instance_settings SET visibility = 'secret'"));
      await run("UPDATE instance_settings SET visibility = 'redacted'");
    });
  });

  describe("machine review", () => {
    it("starts as the one default row: off, button mode, 20 an hour, 5 a person", async () => {
      expect(
        await t.db
          .prepare(
            "SELECT id, enabled, confirmed_host, model, instructions, mode, hourly_limit, person_hourly_limit, window_start, window_count FROM review_settings",
          )
          .all()
          .then((r) => r.results),
      ).toEqual([
        {
          id: 1,
          enabled: 0,
          confirmed_host: null,
          model: null,
          instructions: null,
          mode: "button",
          hourly_limit: 20,
          person_hourly_limit: 5,
          window_start: null,
          window_count: 0,
        },
      ]);
      await rejects(run("INSERT INTO review_settings (id) VALUES (2)"));
    });
    it("cannot be on without a model and a confirmed host, and limits mode and the hourly limits", async () => {
      await rejects(run("UPDATE review_settings SET enabled = 1"));
      await rejects(run("UPDATE review_settings SET enabled = 1, model = 'm'"));
      await rejects(run("UPDATE review_settings SET enabled = 1, confirmed_host = 'h.example'"));
      await run("UPDATE review_settings SET enabled = 1, model = 'm', confirmed_host = 'h.example'");
      await rejects(run("UPDATE review_settings SET mode = 'always'"));
      await rejects(run("UPDATE review_settings SET hourly_limit = 0"));
      await rejects(run("UPDATE review_settings SET hourly_limit = 501"));
      await rejects(run("UPDATE review_settings SET person_hourly_limit = 101"));
    });
    it("keeps a running review without text or a finish, and a finished one with both, for a set that exists", async () => {
      await set();
      const review = (state: string, text: string | null, finished: string | null, setId = "birthday-party") =>
        run(
          "INSERT OR REPLACE INTO reviews (set_id, number, state, run_id, model, revs_json, text, started_at, deadline_at, finished_at) VALUES (?, 1, ?, 'r', 'm', '{}', ?, ?, ?, ?)",
          setId,
          state,
          text,
          now,
          now,
          finished,
        );
      await rejects(review("running", null, now));
      await rejects(review("done", null, now));
      await rejects(review("done", "ok", null));
      await rejects(review("running", null, null, "nope"));
      await review("running", null, null);
      await review("done", "ok", now);
      await review("failed", "timeout", now);
      await rejects(run("UPDATE reviews SET number = 0"));
      await run("DELETE FROM sets WHERE id = 'birthday-party'");
      expect(await t.db.prepare("SELECT count(*) AS n FROM reviews").first<{ n: number }>()).toEqual({ n: 0 });
    });
    it("counts a person's reviews under a hex fingerprint only", async () => {
      await rejects(run("INSERT INTO review_usage (fingerprint, window_start, count) VALUES ('pat@example.org', ?, 1)", now));
      await rejects(run("INSERT INTO review_usage (fingerprint, window_start, count) VALUES (?, ?, 0)", "a".repeat(64), now));
      await run("INSERT INTO review_usage (fingerprint, window_start, count) VALUES (?, ?, 1)", "a".repeat(64), now);
    });
  });

  describe("foreign keys are enforced", () => {
    it("rejects a document of a set that does not exist", async () => {
      await rejects(
        run(
          "INSERT INTO documents (set_id, id, sort_order, title, amendment_rules_json, text, sha) VALUES ('nope', 'd', 0, 't', '[]', '', 'x')",
        ),
      );
    });
    it("rejects a proposal of a set that does not exist", () => rejects(proposal()));
    it("rejects a revision of a proposal that does not exist", async () => {
      await set();
      await rejects(revision("A").run());
    });
    it("rejects a role for a member who does not exist", async () => {
      await set();
      await rejects(run("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'birthday-party', 'member')", "a".repeat(64)));
    });
    it("rejects a parent proposal that does not exist", async () => {
      await set();
      await rejects(proposal("A.a1", 1, { parent_id: "A" }));
    });
    // A deferred foreign key fails at commit; local D1 reports that as an opaque "internal error", so
    // assert the refusal, that nothing persisted, and that the database still works afterwards.
    const refusedAndClean = async (p: Promise<unknown>) => {
      expect(
        await p.then(
          () => "accepted",
          () => "refused",
        ),
      ).toBe("refused");
      expect(await t.db.prepare("SELECT count(*) AS n FROM proposals").first()).toEqual({ n: 0 });
      await proposal("OK", 1);
    };
    it("rejects a proposal whose current_rev names no revision", async () => {
      await set();
      await refusedAndClean(proposal("A", 1, { current_rev: 2 }));
    });
    it("rejects a proposal inserted without any revision", async () => {
      await set();
      await refusedAndClean(
        run(
          "INSERT INTO proposals (set_id, id, number, cycle, proposer_name, status_id, current_rev, created_at, updated_at) VALUES ('birthday-party', 'A', 1, '2027', 'x', 'proposed', 1, ?, ?)",
          now,
          now,
        ),
      );
    });
    it("accepts a proposal and its revision in one batch", async () => {
      await set();
      await proposal();
      expect(await t.db.prepare("SELECT count(*) AS n FROM proposal_revisions").first()).toEqual({ n: 1 });
    });
    it("keeps the adopted text of an old base by hash, per document", async () => {
      await set();
      await run(
        "INSERT INTO documents (set_id, id, sort_order, title, amendment_rules_json, text, sha) VALUES ('birthday-party', 'bylaws', 0, 't', '[]', 'new', 'h2')",
      );
      await run("INSERT INTO base_texts (set_id, doc_id, sha, text) VALUES ('birthday-party', 'bylaws', 'h1', 'old')");
      await rejects(run("INSERT INTO base_texts (set_id, doc_id, sha, text) VALUES ('birthday-party', 'bylaws', 'h1', 'again')"));
      await rejects(run("INSERT INTO base_texts (set_id, doc_id, sha, text) VALUES ('birthday-party', 'nope', 'h1', 'x')"));
    });
  });

  describe("value constraints", () => {
    beforeEach(() => set());
    it("refuses text that is not JSON in any *_json column, and lets a nullable one be NULL", async () => {
      await rejects(run("INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES ('bad', 1, '{', ?)", now));
      await rejects(run("UPDATE sets SET new_term_json = 'not json'"));
      await run("UPDATE sets SET new_term_json = NULL");
      await run("UPDATE sets SET new_term_json = '{\"v\":2}'");
      await rejects(run("UPDATE instance_settings SET branding_json = ''"));
      await rejects(run("UPDATE instance_settings SET organization_json = '{\"name\":'"));
      await rejects(proposal("A", 1).then(() => run("UPDATE proposal_revisions SET changes_json = '[}'")));
    });
    it("refuses a stored snapshot body that is not JSON", async () => {
      const put = (body: string) =>
        run(`INSERT OR REPLACE INTO snapshot_body (id, engine, revision, visibility, body) VALUES (1, 'e', 1, 'private', '${body}')`);
      await put("{}");
      await run("UPDATE snapshot_body SET body = json_set(body, '$.revision', 2)"); // the patch path stays valid
      await rejects(put("{"));
      await rejects(put(""));
    });
    it("covers every *_json column in the schema", async () => {
      const { results } = await t.db
        .prepare(
          "SELECT m.name AS tbl, p.name AS col FROM sqlite_master m, pragma_table_info(m.name) p WHERE m.type = 'table' AND p.name LIKE '%\\_json' ESCAPE '\\'",
        )
        .all<{ tbl: string; col: string }>();
      expect(results.length).toBe(17);
      for (const { tbl, col } of results) {
        const { sql } = (await t.db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").bind(tbl).first<{ sql: string }>())!;
        expect(sql, `${tbl}.${col}`).toContain(`json_valid(${col})`);
      }
    });
    it("limits proposal state and lock_state", async () => {
      await rejects(proposal("A", 1, { state: "deleted" }));
      await rejects(proposal("A", 1, { lock_state: "frozen" }));
      for (const [i, state] of ["open", "withdrawn", "cycle-closed", "folded"].entries()) await proposal(`P${i}`, i + 1, { state });
    });
    it("gives every proposal a distinct number across the instance", async () => {
      await proposal("A", 1);
      await rejects(proposal("B", 1));
    });
    it("limits member roles to chair, member, alternate and nonvoting", async () => {
      const fp = "b".repeat(64);
      await run("INSERT INTO members (fingerprint, name, created_at) VALUES (?, 'Pat', ?)", fp, now);
      await rejects(run("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'birthday-party', 'reader')", fp));
      await run("INSERT INTO member_roles (fingerprint, set_id, role) VALUES (?, 'birthday-party', 'chair')", fp);
    });
    it("gives each member an id that is never given to another, and keeps the fingerprint unique", async () => {
      const add = (fp: string) => run("INSERT INTO members (fingerprint, name, created_at) VALUES (?, 'Pat', ?)", fp, now);
      await add("a".repeat(64));
      await add("b".repeat(64));
      await rejects(add("b".repeat(64)));
      expect((await t.db.prepare("SELECT id FROM members ORDER BY id").all<{ id: number }>()).results.map((r) => r.id)).toEqual([1, 2]);
      await run("DELETE FROM members WHERE id = 2");
      await add("c".repeat(64));
      expect((await t.db.prepare("SELECT id FROM members WHERE fingerprint = ?").bind("c".repeat(64)).first<{ id: number }>())!.id).toBe(3);
    });
    const declare = (proposalId: string, forId: string, print: string | null = "d".repeat(64), name: string | null = "Dee") =>
      run(
        "INSERT INTO minority_reports (set_id, proposal_id, for_id, declarer_fingerprint, declarer_name, created_at) VALUES ('birthday-party', ?, ?, ?, ?, ?)",
        proposalId,
        forId,
        print,
        name,
        now,
      );
    it("keeps one declaration per proposal, for a proposal that exists (itself included), a declarer named or not", async () => {
      await proposal("A", 1);
      await proposal("B", 2);
      await rejects(declare("A", "Z")); // no such target
      await rejects(declare("A", "B", "d".repeat(64), null)); // a fingerprint with no name
      await rejects(declare("A", "B", null, "Dee")); // a name with no fingerprint
      await rejects(declare("A", "B", "dee@example.org", "Dee")); // an email cannot be stored there
      await declare("A", "B", null, null); // an import's declaration
      await rejects(declare("A", "B")); // one declaration per proposal
      await declare("B", "B"); // on its own decision
    });
    it("keeps one minority-report signature per person on a declared report, under a hex fingerprint, with an optional note of one to 500 characters", async () => {
      const sign = (proposalId: string, print: string, note: string | null = null) =>
        run(
          "INSERT INTO minority_signers (set_id, proposal_id, fingerprint, name, note, created_at) VALUES ('birthday-party', ?, ?, 'Pat', ?, ?)",
          proposalId,
          print,
          note,
          now,
        );
      await rejects(sign("A", "a".repeat(64))); // no such proposal
      await proposal();
      await proposal("B", 2);
      await rejects(sign("A", "a".repeat(64))); // A is not declared a minority report
      await declare("A", "B");
      await rejects(sign("A", "c".repeat(64), ""));
      await rejects(sign("A", "c".repeat(64), "x".repeat(501)));
      await sign("A", "c".repeat(64), "Except the second paragraph");
      await sign("A", "a".repeat(64));
      await rejects(sign("A", "a".repeat(64)));
      await sign("A", "b".repeat(64));
      await rejects(sign("A", "pat@example.com")); // an email cannot be stored there
    });
    it("requires a 64-character hex fingerprint, so an email cannot be stored there", async () => {
      await rejects(run("INSERT INTO members (fingerprint, name, created_at) VALUES ('pat@example.com', 'Pat', ?)", now));
    });
    it("holds each kind of event to its shape, and limits edition designation", async () => {
      await proposal();
      const ev = (kind: string) =>
        run(
          "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, note, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', ?, 1, 'n', 'x', ?)",
          kind,
          now,
        );
      for (const kind of ["status", "consider", "return_to_drafting", "withdraw", "restore", "fold", "cycle-closed"]) await ev(kind);
      await rejects(ev("placement")); // the shape CHECKs: a placement names its target, question and outcome
      const ed = (d: string) =>
        run(
          "INSERT INTO editions (set_id, slug, title, designation, published_by_name, published_at, snapshot_json) VALUES ('birthday-party', ?, 't', ?, 'x', ?, '{}')",
          `e-${d}`,
          d,
          now,
        );
      await rejects(ed("beta"));
      for (const d of ["draft", "final", "supplement"]) await ed(d);
    });
    it("binds a formal consideration to an existing revision", async () => {
      await proposal();
      const ev = (bound: number | null) =>
        run(
          "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'consider', ?, 'x', ?)",
          bound,
          now,
        );
      await rejects(ev(null));
      await rejects(ev(9));
      await ev(1);
    });
  });

  it("requires a release of a consideration to say who allowed it and which wording it concerned", async () => {
    await set();
    await proposal();
    const release = (note: string | null, bound: number | null) =>
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, note, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'return_to_drafting', ?, ?, 'x', ?)",
        bound,
        note,
        now,
      );
    await rejects(release(null, 1));
    await rejects(release("  ", 1));
    await rejects(release("By consent", null));
    await release("By consent", 1);
  });

  it("records a reported consensus and agreed wording, each only in its own shape (SPEC §5)", async () => {
    await set();
    await proposal();
    await revision("A", 2).run();
    const ev = (
      kind: string,
      cols: { from?: number | null; bound?: number | null; consensus?: number; tally?: string | null; roll?: string | null; wo?: number },
    ) =>
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, from_rev, consensus, tally_json, roll_json, without_objection, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', ?, ?, ?, ?, ?, ?, ?, 'x', ?)",
        kind,
        cols.bound ?? null,
        cols.from ?? null,
        cols.consensus ?? 0,
        cols.tally ?? null,
        cols.roll ?? null,
        cols.wo ?? 0,
        now,
      );
    const tally = '{"yes":1,"no":0,"abstain":0}';
    await ev("status", { consensus: 1 });
    await rejects(ev("status", { consensus: 1, tally }));
    await rejects(ev("status", { consensus: 1, roll: "[]" }));
    await rejects(ev("status", { consensus: 1, wo: 1 }));
    await rejects(ev("status", { wo: 1, tally }));
    await rejects(ev("status", { wo: 1, roll: "[]" }));
    await rejects(ev("consider", { consensus: 1, bound: 1 }));
    await rejects(ev("status", { consensus: 2 }));
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, consensus, reconsiders_event_id, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'status', 1, 1, 'x', ?)",
        now,
      ),
    ); // a consensus is no reconsideration
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, from_rev, reconsiders_event_id, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'agree', 2, 1, 1, 'x', ?)",
        now,
      ),
    );
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, from_rev, as_amended, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'agree', 2, 1, 1, 'x', ?)",
        now,
      ),
    );
    await ev("agree", { from: 1, bound: 2 });
    await rejects(ev("agree", { bound: 2 })); // names no replaced revision
    await rejects(ev("agree", { from: 1 })); // names no agreed revision (a NULL comparison would pass a CHECK)
    await rejects(ev("agree", { from: 2, bound: 2 })); // not a later revision
    await rejects(ev("agree", { from: 1, bound: 2, tally }));
    await rejects(ev("agree", { from: 1, bound: 2, wo: 1 }));
    await rejects(ev("agree", { from: 1, bound: 9 })); // no such revision
    await rejects(ev("status", { from: 1 })); // from_rev belongs to agreed wording only
  });

  it("records a placement vote and a correction only in their own shapes (SPEC §5)", async () => {
    await set();
    await proposal();
    const tally = '{"yes":7,"no":2,"abstain":0}';
    await run(
      "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, tally_json, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'status', 1, ?, 'x', ?)",
      tally,
      now,
    );
    const place = (question: string | null, extra = "") =>
      run(
        `INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, target_event_id, placement, carried, question, tally_json, recorder_name, created_at${extra ? ", reconsiders_event_id" : ""}) VALUES ('birthday-party', 'A', 'proposed', 'placement', 1, 1, 'cut', 1, ?, ?, 'x', ?${extra})`,
        question,
        tally,
        now,
      );
    const correct = (ballot: string | null, bound: number | null = null) =>
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, target_event_id, note, ballot, tally_json, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'correction', ?, 1, 'Miscopied', ?, ?, 'x', ?)",
        bound,
        ballot,
        tally,
        now,
      );
    await rejects(place(null));
    await rejects(place("  "));
    await rejects(place("Remove it?", ", 1")); // a placement is no reconsideration
    await place("Remove it?");
    await rejects(correct(null));
    await rejects(correct("Minutes", 1)); // a correction binds no wording
    await correct("Minutes");
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, target_event_id, note, ballot, roll_json, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'correction', NULL, 1, 'Miscopied', 'Minutes', '[]', 'x', ?)",
        now,
      ),
    ); // a correction carries its count
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, target_event_id, placement, carried, question, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'placement', 1, 1, 'cut', 1, 'q', 'x', ?)",
        now,
      ),
    ); // a placement says how it was decided
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, target_event_id, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'status', 1, 1, 'x', ?)",
        now,
      ),
    ); // only these two name a target
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, placement, carried, question, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'placement', 1, 'cut', 1, 'q', 'x', ?)",
        now,
      ),
    ); // a placement names its decision
    await rejects(
      run(
        "INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, bound_rev, target_event_id, placement, carried, question, recorder_name, created_at) VALUES ('birthday-party', 'A', 'proposed', 'placement', 1, 1, 'held', 1, 'q', 'x', ?)",
        now,
      ),
    );
  });

  describe("the columns a kind of event may use (SPEC §7, Closed lists)", () => {
    // The kinds of the frozen base, never added to: a kind that comes later is held by the Worker and the restore check.
    const BASE_KINDS =
      "status consider return_to_drafting agree withdraw restore fold cycle-closed placement correction held-over hold-undone assigned outcome".split(
        " ",
      );
    const ONLY: [string, Record<string, unknown>, string[]][] = [
      ["target_event_id", { target_event_id: 1 }, ["placement", "correction", "hold-undone", "outcome"]],
      ["from_rev", { from_rev: 1 }, ["agree"]],
      ["held_to", { held_to: "2027-01-01" }, ["held-over"]],
      ["consensus", { consensus: 1 }, ["status", "placement"]],
      ["a placement's outcome", { placement: "cut", carried: 1, question: "q" }, ["placement"]],
    ];
    const ev = (kind: string, cols: Record<string, unknown> = {}) => {
      const row = { bound_rev: 2, note: "n", ...cols };
      const keys = Object.keys(row);
      return run(
        `INSERT INTO status_events (set_id, proposal_id, status_id, event_kind, recorder_name, created_at, ${keys.join(", ")}) VALUES ('birthday-party', 'A', 'proposed', ?, 'x', ?${", ?".repeat(keys.length)})`,
        kind,
        now,
        ...Object.values(row),
      );
    };
    beforeEach(async () => {
      await set();
      await proposal();
      await revision("A", 2).run();
      await ev("status");
    });

    it("names the kinds of the base alike in every rule, and all of them are still on the list", async () => {
      const { sql } = (await t.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'status_events'").first<{ sql: string }>())!;
      const lists = [...sql.matchAll(/event_kind NOT IN \(([^)]*)\)/g)].map((m) => m[1]!.split(", ").map((k) => k.slice(1, -1)));
      expect(lists).toEqual(ONLY.map(() => BASE_KINDS));
      expect(EVENT_KINDS).toEqual(expect.arrayContaining(BASE_KINDS));
    });

    /** What a kind must carry: without it a row is refused for that, and shows nothing about the column it may not have. */
    const NEEDS: Record<string, Record<string, unknown>> = {
      agree: { from_rev: 1 },
      placement: { target_event_id: 1, placement: "cut", carried: 1, question: "q", consensus: 1 },
      correction: { target_event_id: 1, ballot: "b", tally_json: '{"yes":1,"no":0,"abstain":0}', bound_rev: null },
      "held-over": { held_to: "2027-01-01" },
      "hold-undone": { target_event_id: 1 },
      outcome: { target_event_id: 1, bound_rev: null },
    };

    it.each(ONLY)("keeps %s to the kinds of the base that carry it, and leaves it to a later kind", async (_, cols, carriers) => {
      for (const kind of BASE_KINDS) {
        await ev(kind, NEEDS[kind]);
        if (!carriers.includes(kind)) await rejects(ev(kind, { ...NEEDS[kind], ...cols }));
      }
      await ev("later-kind", cols);
    });

    it("holds a later kind to what a consensus and consent may not come with, and lets it carry none of these", async () => {
      const tally_json = '{"yes":1,"no":0,"abstain":0}';
      await ev("later-kind");
      for (const with_ of [{ tally_json }, { roll_json: "[]" }, { without_objection: 1 }, { reconsiders_event_id: 1 }])
        await rejects(ev("later-kind", { consensus: 1, ...with_ }));
      for (const with_ of [{ tally_json }, { roll_json: "[]" }]) await rejects(ev("later-kind", { without_objection: 1, ...with_ }));
    });
  });

  it("accepts only lower-case names for sets and editions, the ones the routes can serve", async () => {
    for (const id of ["BIRTHDAY-PARTY", "birthday_party", "", "-x", "a b", "a/b"]) await rejects(set(id));
    for (const id of ["birthday-party", "lp-national", "a1"]) await set(id);
    const ed = (slug: string) =>
      run(
        "INSERT INTO editions (set_id, slug, title, designation, published_by_name, published_at, snapshot_json) VALUES ('birthday-party', ?, 't', 'draft', 'x', ?, '{}')",
        slug,
        now,
      );
    for (const slug of ["Draft_1", "draft 1", "", "../x"]) await rejects(ed(slug));
    await ed("draft-1");
  });

  it("refuses a proposal that is its own parent", async () => {
    await set();
    await rejects(proposal("A", 1, { parent_id: "A" }));
  });

  it("indexes the children of a proposal, so deleting one does not scan them", async () => {
    const { results } = await t.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('comments_by_proposal', 'status_events_by_proposal')")
      .all<{ name: string }>();
    expect(results.map((r) => r.name).sort()).toEqual(["comments_by_proposal", "status_events_by_proposal"]);
  });

  it("rolls a whole batch back when one statement fails", async () => {
    await set();
    const bad = t.db.batch([
      t.db.prepare("INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES ('second', 1, '{}', ?)").bind(now),
      t.db.prepare("INSERT INTO sets (id, sort_order, config_json, updated_at) VALUES ('birthday-party', 2, '{}', ?)").bind(now),
    ]);
    await rejects(bad);
    expect(await t.db.prepare("SELECT count(*) AS n FROM sets").first()).toEqual({ n: 1 });
  });
});
