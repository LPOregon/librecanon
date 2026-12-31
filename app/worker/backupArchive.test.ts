import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import {
  Archive,
  build,
  call,
  CHAIR,
  exported,
  find,
  importSet,
  MINI,
  listed,
  restore,
  ROOT,
  Row,
  Rows,
  rowsOf,
  snapshot,
  t,
  tampered,
  TEXT,
  builtArchive,
  refused,
} from "./backupKit";

// The staged restore of an archive that is not what the engine writes, in three files (with backup.test.ts's own) so that each runs on its own worker.
// Here: the shape of the file, its columns, and whether the record holds together.
describe("restore", { timeout: 60_000 }, () => {
  it("takes back a year's close whose carried proposal had a second hold taken back: the first one is its reason", async () => {
    await build();
    const post = async (path: string, body: Record<string, unknown>, as: string) => {
      const res = await call(path, { set: "mini", ...body }, as);
      expect(res.status, await res.clone().text()).toBe(201);
    };
    const date = "2026-11-17";
    for (const note of ["First reason", "Second reason"]) await post("/api/proposal/3/hold-over", { to: "2026-12-01", note, date }, CHAIR);
    const last = await t.db.prepare("SELECT MAX(id) AS id FROM status_events").first<{ id: number }>();
    await post("/api/proposal/3/hold-over/undo", { event: last!.id, date }, CHAIR);
    const at = await t.db.prepare("SELECT data_version AS version FROM instance_settings").first<{ version: number }>();
    await post(
      "/api/admin/new-term",
      {
        expectedDataVersion: at!.version,
        expected: { cycle: "2027" },
        cycle: "2029",
        rows: [
          { number: 1, outcome: "close", note: "" },
          { number: 2, outcome: "close", note: "" },
          { number: 3, outcome: "carry", note: "" },
        ],
      },
      ROOT,
    );
    const carried = await t.db
      .prepare("SELECT origin_text AS origin FROM proposal_revisions WHERE reason = 'seed' AND origin_text LIKE 'Carried forward%'")
      .first<{ origin: string }>();
    expect(carried!.origin).toContain("First reason");
    const res = await restore(tampered(await exported(), () => undefined));
    expect(res.status, await res.clone().text()).toBeLessThan(300);
  });
  describe("an archive that is not what the engine writes", () => {
    let a: Archive;
    beforeEach(async () => void (a = await t.fixture(builtArchive)));

    it("must name its format and version", async () => {
      await refused(
        tampered(a, (c) => void (c["format"] = "librecanon-backup-v1")),
        /invalid-backup-file/,
      );
      await refused(
        tampered(a, (c) => void (c["v"] = 1)),
        /invalid-backup-file/,
      );
    });
    it("must hold every table, as a list", async () => {
      await refused(
        tampered(a, (c) => void delete c["comments"]),
        /invalid-backup-file/,
      );
      await refused(
        tampered(a, (c) => void (c["proposals"] = {})),
        /invalid-backup-file/,
      );
    });
    it("must give each row exactly the columns of its table, of the right types", async () => {
      await refused(
        tampered(a, (c) => void delete find(c, "comments", { proposal_id: "A" })["body"]),
        /comments has no column body/,
      );
      await refused(
        tampered(a, (c) => void (find(c, "comments", { proposal_id: "A" })["secret"] = "x")),
        /comments has an unknown column secret/,
      );
      // Nothing fills in a column an archive left out (SPEC §7).
      await refused(
        tampered(a, (c) => {
          const row = find(c, "proposals", { id: "A" });
          delete row["filing_key_hash"];
          delete row["filing_body_hash"];
        }),
        /proposals has no column filing_key_hash\nproposals has no column filing_body_hash/,
      );
      await refused(
        tampered(a, (c) => void (find(c, "proposals", { id: "A" })["number"] = "1")),
        /proposals \.number must be an integer or null/,
      );
      await refused(
        tampered(a, (c) => void (find(c, "members", { name: "Pat Member" })["admin"] = null)),
        /members \.admin must be an integer/,
      );
    });
    it("must hold JSON where a column is JSON", async () => {
      await refused(
        tampered(a, (c) => void (find(c, "proposalRevisions", { proposal_id: "A", rev: 1 })["sections_json"] = "{nope")),
        /proposalRevisions \.sections_json is not JSON/,
      );
      await refused(
        tampered(a, (c) => void ((c["instanceSettings"] as Record<string, unknown>)["branding_json"] = "{nope")),
        /instanceSettings \.branding_json is not JSON/,
      );
      await refused(
        tampered(a, (c) => void (find(c, "sets", { id: "mini" })["config_json"] = "")),
        /sets \.config_json is not JSON/,
      );
    });
    it("must hold a set config the engine reads", async () => {
      await refused(
        tampered(a, (c) => void (find(c, "sets", { id: "mini" })["config_json"] = JSON.stringify({ v: 2, id: "mini" }))),
        /sets\[1\] does not hold a valid v2 config/,
      );
    });
    it("must carry each document's own hash", async () => {
      await refused(
        tampered(a, (c) => void (find(c, "documents", { id: "bylaws" })["text"] = TEXT)),
        /documents\[1\] text does not match its hash/,
      );
    });
    it("must carry each base text's own hash", async () => {
      await refused(
        tampered(a, (c) => void (rowsOf(c, "baseTexts")[0]!["text"] = "# Other\n")),
        /baseTexts\[1\] text does not match its hash/,
      );
    });
    it("must keep the current text of each document among its base texts", async () => {
      const current = (a["documents"] as Rows)[0]!["sha"];
      await refused(
        tampered(a, (c) => void (c["baseTexts"] = rowsOf(c, "baseTexts").filter((b) => b["sha"] !== current))),
        /documents\[1\] has no entry for its current text/,
      );
    });
    /** The archive without the text the bylaws had before the import, and with nothing that says there was one. */
    const withoutOld = async () => {
      const old = await sha(TEXT);
      return (c: Archive) => {
        c["baseTexts"] = rowsOf(c, "baseTexts").filter((b) => b["sha"] !== old);
        find(c, "documents", { id: "bylaws" })["previous_sha"] = null;
      };
    };
    it("must keep the base text a revision was written on: without it the proposal could never be rebased", async () => {
      await refused(
        tampered(a, await withoutOld()),
        /proposalRevisions\[1\] has a baseSha absent from the adopted texts and ancestor revisions/,
      );
    });
    it("takes a base that is an ancestor's revision rather than an adopted text", async () => {
      // A.a1 is written on A's text, not on any adopted text: dropping every old base text leaves A.a1's base resolved through its parent, and A's through nothing.
      const res = await restore(tampered(a, await withoutOld()));
      const problems = await listed(res);
      expect(problems).toMatch(/proposalRevisions\[1\] has a baseSha absent/);
      expect(problems).not.toMatch(/proposalRevisions\[2\]/);
    });
    it("must keep the status a proposal's recorded events derive", async () => {
      await refused(
        tampered(a, (c) => void (find(c, "proposals", { id: "A.a1" })["status_id"] = "pending")),
        /proposals\[2\] state, status or lock does not match its history/,
      );
    });
    /** The archive says the committee recommended #D, a declared minority report, after everything else. */
    const recommend = (c: Archive) => {
      const events = rowsOf(c, "statusEvents");
      const decision = events.find((e) => e["event_kind"] === "status" && e["bound_rev"] !== null)!;
      events.push({ ...decision, id: Math.max(...events.map((e) => Number(e["id"]))) + 1, proposal_id: "D", status_id: "recommended" });
      Object.assign(find(c, "proposals", { id: "D" }), { status_id: "recommended", lock_state: "decided" });
    };
    it("must not archive a proposal with a package status as a minority report", async () => {
      await refused(tampered(a, recommend), /minorityReports\[1\] is a standing recommendation, so it cannot be a minority report/);
    });
    it("takes a minority report on its own decision, reconsidered or not, and refuses one that was never decided or is recommended", async () => {
      const own = (b: Archive) => tampered(b, (c) => void (rowsOf(c, "minorityReports")[0]!["for_id"] = "D"));
      const cut = "  - { id: cut, label: Cut, applies_to: [proposal], decided: true, roles: [chair] }\n";
      expect((await importSet(MINI.replace("statuses:\n", "statuses:\n" + cut), { "bylaws.md": TEXT })).status).toBe(201);
      const record = (body: Record<string, unknown>) => call("/api/status", { set: "mini", number: 3, ...body }, CHAIR);
      const reopen = async () => {
        const last = (await t.db.prepare("SELECT MAX(id) AS id FROM status_events WHERE proposal_id = 'D'").first<{ id: number }>())!.id;
        expect((await record({ event: "status", reconsidersEventId: last, note: "Again" })).status).toBe(201);
      };
      expect((await record({ event: "status", status: "cut", consensus: true, expectedRev: 1 })).status).toBe(201);
      expect((await restore(own(await exported()))).status).toBe(201);
      await reopen();
      const reopened = await exported();
      expect((await restore(own(reopened))).status).toBe(201);
      // The write path takes no declaration where only a recommendation was reopened.
      await refused(
        tampered(own(reopened), (c) => {
          for (const event of rowsOf(c, "statusEvents")) if (event["status_id"] === "cut") event["status_id"] = "recommended";
        }),
        /minorityReports\[1\] answers no decided top-level proposal/,
      );
      // Recommended is a package status: it is the committee's own report.
      await refused(
        tampered(own(reopened), recommend),
        /minorityReports\[1\] is a standing recommendation, so it cannot be a minority report/,
      );
    });
    it("must keep the lock a proposal's recorded events derive", async () => {
      await refused(
        tampered(a, (c) => void (find(c, "proposals", { id: "A" })["lock_state"] = "draft")),
        /proposals\[1\] state, status or lock does not match its history/,
      );
      await refused(
        tampered(a, (c) => void (find(c, "proposals", { id: "A" })["lock_state"] = "decided")),
        /proposals\[1\] state, status or lock does not match its history/,
      );
    });
    it("must not record a decision the events do not hold", async () => {
      await refused(
        tampered(a, (c) => void (c["statusEvents"] = rowsOf(c, "statusEvents").filter((e) => e["proposal_id"] !== "A.a1"))),
        /proposals\[2\] state, status or lock does not match its history/,
      );
    });
    it.each([
      [
        "a duplicate proposal id",
        (c: Archive) => void rowsOf(c, "proposals").push({ ...find(c, "proposals", { id: "A" }), number: 9 }),
        /proposals: a row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
      ],
      [
        "a duplicate proposal number",
        (c: Archive) => void (find(c, "proposals", { id: "A.a1" })["number"] = 1),
        /proposals: a row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
      ],
      [
        "a proposal whose parent is not there",
        (c: Archive) => void (find(c, "proposals", { id: "A.a1" })["parent_id"] = "Z"),
        /proposals\[2\] has an invalid parent or amendment depth/,
      ],
      [
        "a proposal whose parent comes after it",
        (c: Archive) => void (find(c, "proposals", { id: "A" })["parent_id"] = "A.a1"),
        /proposals\[1\] has an invalid parent or amendment depth/,
      ],
      [
        "a proposal whose current revision is missing",
        (c: Archive) => void (find(c, "proposals", { id: "A" })["current_rev"] = 7),
        /proposals\[1\] has an incomplete revision history/,
      ],
      [
        "a revision of no proposal",
        (c: Archive) => void (find(c, "proposalRevisions", { proposal_id: "A" })["proposal_id"] = "Z"),
        /proposals\[1\] has an incomplete revision history/,
      ],
      [
        "a comment on no proposal",
        (c: Archive) => void (find(c, "comments", { proposal_id: "A" })["proposal_id"] = "Z"),
        /comments\[1\]: belongs to no filed proposal/,
      ],
      [
        "an event on no proposal",
        (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["proposal_id"] = "Z"),
        /proposals\[1\] state, status or lock does not match its history/,
      ],
      [
        "an event bound to a revision that is not there",
        (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["bound_rev"] = 5),
        /statusEvents\[1\]: bound_rev 5 is no revision of the proposal/,
      ],
      [
        "an event reconsidering one that is not there",
        (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A.a1" })["reconsiders_event_id"] = 99),
        /proposals\[2\] state, status or lock does not match its history/,
      ],
      [
        "a base text of no document",
        (c: Archive) => void rowsOf(c, "baseTexts").unshift({ ...rowsOf(c, "baseTexts")[0]!, doc_id: "ghost" }),
        /baseTexts\[1\] belongs to no document/,
      ],
      [
        "a signature on no proposal",
        (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["proposal_id"] = "Z"),
        /minoritySigners\[1\] is on no minority report/,
      ],
      [
        "a signature under something that is not a fingerprint",
        (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["fingerprint"] = "pat@example.com"),
        /minoritySigners\[1\] has an invalid signer fingerprint/,
      ],
      [
        "a signer name the roster refuses",
        (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["name"] = "<b>x</b>"),
        /minoritySigners\[1\]\.name is not a name the roster accepts/,
      ],
      [
        "a signature on a proposal that is not declared a minority report",
        (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["proposal_id"] = "A"),
        /minoritySigners\[1\] is on no minority report/,
      ],
      [
        "a signer note with a line break",
        (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["note"] = "a\nb"),
        /minoritySigners\[1\] has an invalid note/,
      ],
      [
        "a signer note too long",
        (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["note"] = "x".repeat(501)),
        /minoritySigners\[1\] has an invalid note/,
      ],
      [
        "an empty signer note",
        (c: Archive) => void (rowsOf(c, "minoritySigners")[0]!["note"] = ""),
        /minoritySigners\[1\] has an invalid note/,
      ],
      [
        "a declaration on no proposal",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["proposal_id"] = "Z"),
        /minorityReports\[1\] belongs to no filed top-level proposal/,
      ],
      [
        "a declaration for no proposal of its set",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["for_id"] = "Z"),
        /minorityReports\[1\] does not answer another filed top-level proposal/,
      ],
      [
        "a declaration belonging to an amendment",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["proposal_id"] = "A.a1"),
        /minorityReports\[1\] belongs to no filed top-level proposal/,
      ],
      [
        "a declaration for an amendment",
        (c: Archive) => void Object.assign(rowsOf(c, "minorityReports")[0]!, { proposal_id: "A", for_id: "A.a1" }),
        /minorityReports\[1\] does not answer another filed top-level proposal/,
      ],
      [
        "two declarations answering each other",
        (c: Archive) => void rowsOf(c, "minorityReports").push({ ...rowsOf(c, "minorityReports")[0]!, proposal_id: "A", for_id: "D" }),
        /minorityReports\[1\] does not answer another filed top-level proposal/,
      ],
      [
        "a declaration for itself on a proposal never decided",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["for_id"] = "D"),
        /minorityReports\[1\] answers no decided top-level proposal/,
      ],
      [
        "a declarer that is not a fingerprint",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_fingerprint"] = "pat@example.com"),
        /minorityReports\[1\] has an invalid declarer fingerprint/,
      ],
      [
        "a declarer fingerprint with no name",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_name"] = null),
        /minorityReports\[1\]\.declarer_name is not a name the roster accepts/,
      ],
      [
        "a declarer name with no fingerprint",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_fingerprint"] = null),
        /minorityReports\[1\] has a declarer name without a fingerprint/,
      ],
      [
        "a declarer name the roster refuses",
        (c: Archive) => void (rowsOf(c, "minorityReports")[0]!["declarer_name"] = "<b>x</b>"),
        /minorityReports\[1\]\.declarer_name is not a name the roster accepts/,
      ],
      [
        "the same declaration twice",
        (c: Archive) => void rowsOf(c, "minorityReports").push({ ...rowsOf(c, "minorityReports")[0]! }),
        /minorityReports: a row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
      ],
      [
        "the same signature twice",
        (c: Archive) => void rowsOf(c, "minoritySigners").push({ ...rowsOf(c, "minoritySigners")[0]! }),
        /minoritySigners: a row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
      ],
      [
        "a role in a set that is not there",
        (c: Archive) => void (rowsOf(c, "memberRoles")[0]!["set_id"] = "nowhere"),
        /memberRoles\[1\] belongs to no set or member/,
      ],
      [
        "a role for nobody",
        (c: Archive) => void (rowsOf(c, "memberRoles")[0]!["fingerprint"] = "f".repeat(64)),
        /memberRoles\[1\] belongs to no set or member/,
      ],
      [
        "a document in no set",
        (c: Archive) => void (find(c, "documents", { id: "bylaws" })["set_id"] = "nowhere"),
        /sets\[1\] does not hold exactly the configured documents/,
      ],
      ["an edition in no set", (c: Archive) => void (rowsOf(c, "editions")[0]!["set_id"] = "nowhere"), /editions\[1\] belongs to no set/],
      [
        "a member with a fingerprint that is not one",
        (c: Archive) => void (find(c, "members", { name: "Pat Member" })["fingerprint"] = "pat@example.org"),
        /members\[2\] has an invalid fingerprint/,
      ],
      [
        "a member with no usable id",
        (c: Archive) => void (find(c, "members", { name: "Pat Member" })["id"] = 0),
        /members\[2\] has an invalid member ID/,
      ],
      [
        "a member id too large to count past",
        (c: Archive) => void (find(c, "members", { name: "Pat Member" })["id"] = Number.MAX_SAFE_INTEGER),
        /members\[2\] has an invalid member ID/,
      ],
      [
        "two members with one id",
        (c: Archive) => void (find(c, "members", { name: "Pat Member" })["id"] = find(c, "members", { name: "Chris Chair" })["id"]),
        /members: a row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
      ],
      [
        "a member with a name the roster refuses",
        (c: Archive) => void (find(c, "members", { name: "Pat Member" })["name"] = "<b>Pat</b>"),
        /members\[2\]\.name is not a name the roster accepts/,
      ],
    ])("must hold together: %s", async (_, change, why) => {
      await refused(tampered(a, change), why);
    });

    it("must hold revisions 1..n with the last current: the next edit writes current_rev + 1", async () => {
      const second = { ...find(a, "proposalRevisions", { proposal_id: "A", rev: 1 }), rev: 2 };
      await refused(
        tampered(a, (c) => void rowsOf(c, "proposalRevisions").push(second)),
        /proposals\[1\] has an incomplete revision history/,
      );
      await refused(
        tampered(a, (c) => void (find(c, "proposalRevisions", { proposal_id: "A", rev: 1 })["rev"] = 2)),
        /proposals\[1\] has an incomplete revision history/,
      );
    });
    it.each([
      ["blanks of null", "proposalRevisions", { proposal_id: "A", rev: 1 }, "blanks_json", "null"],
      ["sections that are an object", "proposalRevisions", { proposal_id: "A", rev: 1 }, "sections_json", "{}"],
      ["changes that are not a list", "proposalRevisions", { proposal_id: "A", rev: 1 }, "changes_json", '{"a":1}'],
      [
        "a section with an extra key",
        "proposalRevisions",
        { proposal_id: "A", rev: 1 },
        "sections_json",
        '[{"heading":"H","text":"T","email":"a@b"}]',
      ],
      [
        "a change with an extra key",
        "proposalRevisions",
        { proposal_id: "A", rev: 1 },
        "changes_json",
        '[{"docId":"d","baseSha":"s","text":"t","email":"a@b"}]',
      ],
      ["a tally of null", "statusEvents", { proposal_id: "A.a1" }, "tally_json", "null"],
      ["a roll that is an object", "statusEvents", { proposal_id: "A.a1" }, "roll_json", "{}"],
      ["a tally with an extra key", "statusEvents", { proposal_id: "A.a1" }, "tally_json", '{"yes":3,"no":0,"abstain":1,"email":"a@b"}'],
      [
        "a roll entry with an extra key",
        "statusEvents",
        { proposal_id: "A.a1" },
        "roll_json",
        '[{"member":"M","vote":"yes","email":"a@b"}]',
      ],
      ["an edition that is not frozen", "editions", { slug: "draft-1" }, "snapshot_json", "{}"],
    ])("refuses %s: a column the readers could not take would break every reader", async (_, table, where, column, value) => {
      await refused(
        tampered(a, (c) => void (find(c, table, where)[column] = value)),
        /has a body, blanks or alternatives the readers cannot take|changes_json is not a list|tally_json or roll_json is not a tally or a roll|does not hold a frozen edition the reader can open/,
      );
    });
    it.each([
      ["an accent that would reach the stylesheet", "branding_json", '{"accent":"red;}body{background:url(//x)"}'],
      ["a logo on another origin", "branding_json", '{"logo":"https://evil.example/l.svg"}'],
      ["a javascript url", "organization_json", '{"url":"javascript:alert(1)"}'],
      ["a key of its own invention", "organization_json", '{"name":"M","contact":"a@b.org"}'],
      ["a minority rule of no signers", "minority_report_json", '{"allowed":true,"minSigners":0}'],
    ])("refuses %s in the settings, as the settings endpoint does", async (_, column, value) => {
      await refused(
        tampered(a, (c) => void ((c["instanceSettings"] as Row)[column] = value)),
        new RegExp(`${column} does not pass the settings rules`),
      );
    });
    it("refuses settings the readers could not take", async () => {
      await refused(
        tampered(a, (c) => void ((c["instanceSettings"] as Row)["minority_report_json"] = "null")),
        /instanceSettings\.minority_report_json does not pass the settings rules/,
      );
      await refused(
        tampered(a, (c) => void ((c["instanceSettings"] as Row)["organization_json"] = "[]")),
        /instanceSettings\.organization_json does not pass the settings rules/,
      );
    });
    it("takes an archive whose rows are in no order: restore sorts what the keys need", async () => {
      const shuffled = tampered(
        a,
        (c) => void ["proposals", "proposalRevisions", "statusEvents", "comments"].forEach((k) => rowsOf(c, k).reverse()),
      );
      const before = await snapshot();
      expect((await restore(shuffled)).status).toBe(201);
      expect(JSON.stringify({ ...(await snapshot()), revision: 0 })).toBe(JSON.stringify({ ...before, revision: 0 }));
    });
    it.each([
      ["a later event", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["reconsiders_event_id"] = 2)],
      ["an event of another proposal", (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A.a1" })["reconsiders_event_id"] = 1)],
    ])("must not reconsider %s", async (_, change) => {
      await refused(
        tampered(a, change),
        /reconsiders_event_id \d+ is no earlier event of the proposal|state, status or lock does not match its history/,
      );
    });
  });
});
