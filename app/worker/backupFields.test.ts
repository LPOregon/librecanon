// What each stored field of an archive may hold (SPEC §7, What a restore checks): the values the write routes could have stored, no more and no fewer.
import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import { originText } from "../core/newTerm";
import { filled } from "./backup";
import {
  builtArchive,
  call,
  CHAIR,
  dump,
  exported,
  find,
  listed,
  restore,
  ROOT,
  rowsOf,
  t,
  tampered,
  TEXT,
  type Archive,
  type Row,
} from "./backupKit";

const HIDDEN = "\u202E";
const revision = (c: Archive, id = "A") => find(c, "proposalRevisions", { proposal_id: id, rev: 1 });
const sections = (...list: unknown[]) => JSON.stringify(list);

describe("restore holds each field to its write route", { timeout: 60_000 }, () => {
  let a: Archive;
  beforeEach(async () => void (a = await t.fixture(builtArchive)));

  const refused = async (change: (c: Archive) => void, why: RegExp) => {
    const before = await dump();
    const res = await restore(tampered(a, change));
    expect(res.status).toBe(400);
    expect(await listed(res)).toMatch(why);
    expect(await dump()).toEqual(before);
  };
  const taken = async (change: (c: Archive) => void) => {
    const res = await restore(tampered(a, change));
    expect(res.status === 201 ? "" : await listed(res)).toBe("");
  };

  describe("a revision", () => {
    it.each<[string, Row, RegExp]>([
      ["a title over 120 characters", { title: "x".repeat(121) }, /proposalRevisions\[1\]\.title/],
      ["a title of two lines", { title: "One\nTwo" }, /\.title/],
      ["a blank title", { title: " " }, /\.title/],
      ["a hidden character in the title", { title: `Dues${HIDDEN}` }, /\.title/],
      ["a hidden character in a section", { sections_json: sections({ heading: "Justification", text: `So${HIDDEN}.` }) }, /has a body/],
      ["NUL in a section", { sections_json: sections({ heading: "Justification", text: "So\u0000." }) }, /has a body/],
      ["half of a character in a section", { sections_json: '[{"heading":"Justification","text":"So\\ud800"}]' }, /has a body/],
      ["a section over 10,000 characters", { sections_json: sections({ heading: "H", text: "x".repeat(10_001) }) }, /has a body/],
      ["a blank section", { sections_json: sections({ heading: "H", text: " " }) }, /has a body/],
      ["a heading of two lines", { sections_json: sections({ heading: "A\nB", text: "So." }) }, /has a body/],
      [
        "more than ten sections",
        { sections_json: sections(...Array.from({ length: 11 }, (_, i) => ({ heading: `H${i}`, text: "So." }))) },
        /has a body/,
      ],
      ["an alternative that is no proposal id", { alternatives_json: '["not an id"]' }, /has a body, blanks or alternatives/],
      ["an alternative named twice", { alternatives_json: '["D","D"]' }, /has a body, blanks or alternatives/],
      ["a Depends on line over 200 characters", { condition_text: "x".repeat(201) }, /\.condition_text/],
      ["a Depends on line with a hidden character", { condition_text: `If #D${HIDDEN}` }, /\.condition_text/],
      ["an origin of two lines", { origin_text: "Carried\nforward" }, /\.origin_text/],
      ["an origin with a hidden character", { origin_text: `From${HIDDEN}` }, /\.origin_text/],
      ["an origin over 1,000 characters", { origin_text: "x".repeat(1001) }, /\.origin_text/],
      ["a report number of two lines", { report_number: "4\n5" }, /\.report_number/],
      ["a report number over 1,000 characters", { report_number: "4".repeat(1001) }, /\.report_number/],
    ])("refuses %s", async (_, over, why) => {
      await refused((c) => void Object.assign(revision(c), over), why);
    });

    it("takes the longest a route stores of each, and a chair's change of title", async () => {
      await taken((c) => {
        Object.assign(revision(c), {
          title: "x".repeat(120),
          sections_json: sections({ heading: "H".repeat(80), text: "x".repeat(10_000) }),
          alternatives_json: '["D"]',
          condition_text: "x".repeat(200),
          origin_text: "x".repeat(1000),
          report_number: "4".repeat(1000),
        });
        rowsOf(c, "proposalRevisions").push({ ...revision(c), rev: 2, reason: "title", title: "A plainer title" });
        find(c, "proposals", { id: "A" })["current_rev"] = 2;
      });
    });

    it("takes what New term writes: the longest origin, and a Depends on line that grew when its letters were renumbered", async () => {
      const old = { number: 9, id: "Z", cycle: "2".repeat(200), reportNumber: "4".repeat(1000) };
      await taken(
        (c) =>
          void Object.assign(revision(c), {
            origin_text: originText(old, "1".repeat(200), "n".repeat(500), "h".repeat(500)),
            condition_text: "#AAA ".repeat(60) + "all pass",
          }),
      );
      // Only a carried proposal's line grows.
      await refused((c) => void (revision(c)["condition_text"] = "#AAA ".repeat(60) + "all pass"), /\.condition_text/);
    });

    it.each<[string, string, string]>([
      ["itself", "A", "A"],
      ["a proposal that is not there", "A", "Z"],
    ])("refuses %s as a competing version", async (_, id, other) => {
      await refused((c) => void (revision(c, id)["alternatives_json"] = JSON.stringify(["D", other])), /names a competing version/);
    });

    // v0.11.0 stored these; the write routes refuse a new one (`alternativesRefusal`).
    it.each<[string, string, string]>([
      ["the proposal it amends", "A.a1", "A"],
      ["its own amendment", "A", "A.a1"],
    ])("takes %s as a competing version", async (_, id, other) => {
      await taken((c) => void (revision(c, id)["alternatives_json"] = JSON.stringify(["D", other])));
    });
  });

  describe("an event", () => {
    const vote = (over: Row) => (c: Archive) => void Object.assign(find(c, "statusEvents", { proposal_id: "A.a1" }), over);
    const consider = (over: Row) => (c: Archive) => void Object.assign(find(c, "statusEvents", { proposal_id: "A" }), over);
    const roll = (...list: [string, string][]) => JSON.stringify(list.map(([member, v]) => ({ member, vote: v })));
    const tally = (yes: number, no: number, abstain: number) => JSON.stringify({ yes, no, abstain });

    it.each<[string, (c: Archive) => void, RegExp]>([
      [
        "a voter name the roster refuses",
        vote({ roll_json: roll(["<b>x</b>", "yes"]), tally_json: tally(1, 0, 0) }),
        /is not a tally or a roll/,
      ],
      ["a vote no form offers", vote({ roll_json: roll(["Pat Member", "maybe"]), tally_json: tally(0, 0, 0) }), /is not a tally or a roll/],
      [
        "one voter twice",
        vote({ roll_json: roll(["Pat Member", "yes"], ["Pat Member", "yes"]), tally_json: tally(2, 0, 0) }),
        /is not a tally or a roll/,
      ],
      ["an empty roll", vote({ roll_json: "[]", tally_json: tally(0, 0, 0) }), /is not a tally or a roll/],
      ["a count no body has", vote({ tally_json: tally(10_001, 0, 0) }), /is not a tally or a roll/],
      ["a count its roll does not give", vote({ roll_json: roll(["Pat Member", "yes"]) }), /the tally is not its roll's count/],
      ["a roll with no count", vote({ roll_json: roll(["Pat Member", "yes"]), tally_json: null }), /the tally is not its roll's count/],
      ["a note over 500 characters", vote({ note: "x".repeat(501) }), /note is not one line/],
      ["a note of two lines", consider({ note: "One\nTwo" }), /note is not one line/],
      ["a note with a hidden character", vote({ note: `Fee${HIDDEN}` }), /note is not one line/],
      ["an empty note", vote({ note: "" }), /note is not one line/],
      ["a source over 200 characters", vote({ ballot: "x".repeat(201) }), /ballot is not one line/],
      ["a source with a hidden character", vote({ ballot: `p. 2${HIDDEN}` }), /ballot is not one line/],
      ["a question on a vote that places nothing", vote({ question: "Remove it?" }), /a placement states its question/],
      ["a vote on an opening", consider({ tally_json: tally(1, 0, 0) }), /carries no vote/],
      ["a source on an opening", consider({ ballot: "Minutes" }), /carries no vote/],
      ["a date that is not one", vote({ recorded_date: "last Tuesday" }), /recorded_date is not a date/],
      ["a status that is no id", consider({ status_id: "Under <b>review</b>" }), /status_id|does not match its history/],
    ])("refuses %s", async (_, change, why) => {
      await refused(change, why);
    });

    it("takes a roll with someone absent, and the longest note and source", async () => {
      await taken(
        vote({
          roll_json: roll(["Pat Member", "yes"], ["Chris Chair", "absent"], ["Lee Moved", "abstain"]),
          tally_json: tally(1, 0, 1),
          note: "x".repeat(500),
          ballot: "x".repeat(200),
        }),
      );
    });

    it("takes a close whose longest note also names the copy, and the outcome put right after it", async () => {
      await taken((c) => {
        const base = { ...find(c, "statusEvents", { proposal_id: "A" }), bound_rev: null, proposal_id: "D", ballot: null };
        rowsOf(c, "statusEvents").push(
          { ...base, id: 3, event_kind: "cycle-closed", note: `${"x".repeat(500)}; carried forward as #12` },
          { ...base, id: 4, event_kind: "outcome", target_event_id: 3, note: "Adopted as recommended" },
        );
        find(c, "proposals", { id: "D" })["state"] = "cycle-closed";
      });
    });

    it.each<[string, Row, RegExp]>([
      ["no note", { note: null }, /an outcome/],
      ["a note over 500 characters", { note: "x".repeat(501) }, /note is not one line/],
      ["a count", { note: "Adopted", tally_json: tally(1, 0, 0) }, /carries no vote/],
    ])("refuses an outcome with %s", async (_, over, why) => {
      await refused((c) => {
        const base = { ...find(c, "statusEvents", { proposal_id: "A" }), bound_rev: null, proposal_id: "D" };
        rowsOf(c, "statusEvents").push(
          { ...base, id: 3, event_kind: "cycle-closed", note: null },
          { ...base, id: 4, event_kind: "outcome", target_event_id: 3, ...over },
        );
        find(c, "proposals", { id: "D" })["state"] = "cycle-closed";
      }, why);
    });

    it("refuses a placement's question over 500 characters", async () => {
      await refused((c) => {
        const decided = { ...find(c, "statusEvents", { id: 2 }), id: 3, proposal_id: "A", status_id: "recommended" };
        const place = { id: 4, event_kind: "placement", target_event_id: 3, placement: "cut", carried: 1, question: "x".repeat(501) };
        rowsOf(c, "statusEvents").push(decided, { ...decided, ...place });
        Object.assign(find(c, "proposals", { id: "A" }), { status_id: "recommended", lock_state: "decided" });
      }, /question is not one line/);
    });
  });

  describe("a set and its documents", () => {
    const config = (change: (config: Row) => void) => (c: Archive) => {
      const set = find(c, "sets", { id: "mini" });
      const held = JSON.parse(String(set["config_json"])) as Row;
      change(held);
      set["config_json"] = JSON.stringify(held);
    };
    it("refuses a config with a key the import drops, or without the template it always stores", async () => {
      await refused(
        config((held) => void (held["extra"] = { any: "thing" })),
        /sets\[1\] config is not as an import stores it/,
      );
      await refused(
        config((held) => void delete held["template"]),
        /sets\[1\] config is not as an import stores it/,
      );
    });
    it("takes a config whose keys are in another order", async () => {
      await taken((c) => {
        const set = find(c, "sets", { id: "mini" });
        const held = JSON.parse(String(set["config_json"])) as Row;
        set["config_json"] = JSON.stringify(Object.fromEntries(Object.entries(held).reverse()));
      });
    });
    it("takes the text a document had before only with that text", async () => {
      const old = await sha(TEXT);
      expect(find(a, "documents", { id: "bylaws" })["previous_sha"]).toBe(old);
      await refused(
        (c) => void (find(c, "documents", { id: "bylaws" })["previous_sha"] = "a".repeat(64)),
        /documents\[1\] has no entry for its earlier text/,
      );
    });
    it("refuses a cycle that is not one line", async () => {
      await refused((c) => void (find(c, "proposals", { id: "A" })["cycle"] = "2027\n2028"), /proposals\[1\] has an invalid cycle/);
      await refused((c) => void (find(c, "proposals", { id: "A" })["cycle"] = `2027${HIDDEN}`), /proposals\[1\] has an invalid cycle/);
    });
  });

  it("names a broken character, a hidden one, a missing column and a reason nothing stores yet in suggested wording", async () => {
    const own = (JSON.parse(String(revision(a)["changes_json"])) as { docId: string; text: string }[])[0]!;
    const sourceSha = await sha(own.text);
    const suggested = (replacement: string) => (c: Archive) =>
      void rowsOf(c, "passageSuggestions").push({
        suggestion_id: "6f1c2b9e-1d3a-4c5e-8f7a-0b1c2d3e4f5a",
        set_id: "mini",
        proposal_id: "A",
        source_rev: 1,
        doc_id: own.docId,
        source_sha: sourceSha,
        start_line: 2,
        end_line: 3,
        start_column: null,
        end_column: null,
        excerpt: own.text.split("\n")[2],
        replacement,
        author_fingerprint: "a".repeat(64),
        author_name: "Pat Member",
        created_at: "2026-11-17T00:00:00Z",
        reviewed_by: null,
        reviewed_at: null,
        applied_rev: null,
        offered_id: null,
        withdrawn: 0,
      });
    await taken(suggested("Un."));
    a = await exported();
    rowsOf(a, "passageSuggestions").pop();
    await refused(suggested("Un\ud800."), /passageSuggestions\.replacement holds half of a character/);
    await refused(suggested(`Un${HIDDEN}.`), /passageSuggestions\[1\]\.replacement has a hidden character/);
    await refused((c) => {
      suggested("Un.")(c);
      const row = rowsOf(c, "passageSuggestions").at(-1)!;
      delete row["source_rev"];
      delete row["excerpt"];
    }, /passageSuggestions has no column source_rev\npassageSuggestions has no column excerpt/);
    await refused((c) => {
      suggested("Un.")(c);
      rowsOf(c, "passageSuggestions").at(-1)!["reason"] = "Clearer.";
    }, /passageSuggestions\[1\]\.reason is set, and nothing stores one yet/);
  });

  it("reads a column the archive's release did not have yet as null, and restores the same record", async () => {
    // Columns that may be null and are null in every row: what a backup from before a step added them lacks.
    const older = tampered(a, (c) => {
      for (const row of rowsOf(c, "statusEvents")) for (const key of ["question", "held_to"]) delete row[key];
      for (const row of rowsOf(c, "proposalRevisions")) delete row["report_number"];
    });
    const res = await restore(older);
    expect(res.status === 201 ? "" : await listed(res)).toBe("");
    const { instanceSettings: _, auditLog: __, ...now } = await dump();
    expect(a).toMatchObject(now);
  });

  it("fills only the columns that may be null, and over nothing the row has", () => {
    expect(filled({ a: "x", c: 1, z: 2 }, { a: "t?", b: "i?", c: "i", d: "t" })).toEqual({ a: "x", b: null, c: 1, z: 2 });
  });

  it("still checks a row whose missing column mattered", async () => {
    await refused((c) => void delete rowsOf(c, "statusEvents")[0]!["bound_rev"], /breaks a database rule/);
  });

  it.each(["bogus", ""])("refuses the event kind and the revision reason %j", async (value) => {
    await refused((c) => {
      const rows = rowsOf(c, "statusEvents");
      rows.push({ ...rows[0]!, id: 9, event_kind: value });
    }, /statusEvents\[3\] has an unknown event kind/);
    await refused((c) => void (revision(c)["reason"] = value), /proposalRevisions\[1\] has an unknown reason/);
  });

  it("holds a carried proposal's reason to the hold it was carried from", async () => {
    const post = async (path: string, body: Record<string, unknown>, as: string) => {
      const res = await call(path, { set: "mini", ...body }, as);
      expect(res.status, await res.clone().text()).toBe(201);
    };
    const date = "2026-11-17";
    for (const note of ["Clashes with #A.", "Out of time"])
      await post("/api/proposal/3/hold-over", { to: "2026-12-01", note, date }, CHAIR);
    const v = (await t.db.prepare("SELECT data_version AS v FROM instance_settings").first<{ v: number }>())!.v;
    const rows = [1, 2].map((number) => ({ number, outcome: "close", note: "" }));
    await post(
      "/api/admin/new-term",
      {
        expectedDataVersion: v,
        expected: { cycle: "2027" },
        cycle: "2029",
        rows: [...rows, { number: 3, outcome: "carry", note: "Put off" }],
      },
      ROOT,
    );
    a = await exported();
    const copy = rowsOf(a, "proposals").find((p) => p["cycle"] === "2029")!;
    const origin = String(revision(a, String(copy["id"]))["origin_text"]);
    expect(origin).toBe("Carried forward from #3 (D), 2027: Put off. Held over with the reason “Out of time”");
    await taken(() => undefined);
    for (const reason of ["Clashes with #A.", "Refused by the convention"])
      await refused(
        (c) => void (revision(c, String(copy["id"]))["origin_text"] = origin.replace("Out of time", reason)),
        /sets\[1\] has an invalid carried proposal/,
      );
  });
});
