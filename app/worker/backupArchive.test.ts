import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import { openBackupDownload } from "../core/backupTransfer";
import { addEdition, frozenV2 } from "./seedD1";
import {
  Archive,
  build,
  call,
  CHAIR,
  count,
  dump,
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
} from "./backupKit";

// The staged restore of an archive that is not what the engine writes: split from backup.test.ts so the two files run on separate workers.
// The staged restore takes a few round trips per archive, and many tests here restore more than one.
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
    const refused = async (archive: Archive, why: RegExp, status = 400) => {
      const before = await dump();
      const res = await restore(archive);
      expect(res.status).toBe(status);
      if (status === 400) {
        expect(await listed(res)).toMatch(why);
      }
      expect(await dump()).toEqual(before);
    };
    let a: Archive;
    const built = async () => (await build(), exported());
    beforeEach(async () => void (a = await t.fixture(built)));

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
    it.each<[string, (c: Archive) => void, RegExp]>([
      [
        "an id no route accepts",
        (c: Archive) => void (find(c, "proposals", { id: "A" })["id"] = "bad id!"),
        /proposals\[1\] has an invalid proposal ID/,
      ],
      [
        "number 0",
        (c: Archive) => void (find(c, "proposals", { id: "A" })["number"] = 0),
        /proposals\[1\] has an unreachable proposal number/,
      ],
      [
        "a number past ten digits",
        (c: Archive) => void (find(c, "proposals", { id: "A" })["number"] = 10_000_000_000),
        /proposals\[1\] has an unreachable proposal number/,
      ],
      [
        "a state its events do not give",
        (c: Archive) => void (find(c, "proposals", { id: "A" })["state"] = "withdrawn"),
        /proposals\[1\] state, status or lock does not match its history/,
      ],
      [
        "an author name the roster refuses",
        (c: Archive) => void (find(c, "comments", { proposal_id: "A" })["author_name"] = "<b>x</b>"),
        /comments\[1\]: author_name is not a name the roster accepts/,
      ],
      [
        "a recorder name the roster refuses",
        (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["recorder_name"] = "a\nb"),
        /statusEvents\[1\]: recorder_name is not a name the roster accepts/,
      ],
      [
        "a comment over a database row",
        (c: Archive) => void (find(c, "comments", { proposal_id: "A" })["body"] = "x".repeat(2_100_000)),
        /comments is over 2 MB, more than a database row holds/,
      ],
      [
        "a data_version past exact arithmetic",
        (c: Archive) => void ((c["instanceSettings"] as Row)["data_version"] = 2 ** 53 - 1),
        /instanceSettings\.data_version is out of range/,
      ],
      [
        "a set whose documents are not the config's",
        (c: Archive) => ((c["documents"] = []), (c["baseTexts"] = [])),
        /sets\[1\] does not hold exactly the configured documents/,
      ],
      [
        "a reply to no comment",
        (c: Archive) => void rowsOf(c, "comments").push({ ...find(c, "comments", { proposal_id: "A" }), id: 2, reply_to: 9 }),
        /comments\[2\]: reply_to 9 is no earlier public comment on the proposal/,
      ],
      [
        "a reply to a comment on another proposal",
        (c: Archive) =>
          void rowsOf(c, "comments").push({ ...find(c, "comments", { proposal_id: "A" }), id: 2, proposal_id: "D", reply_to: 1 }),
        /comments\[2\]: reply_to 1 is no earlier public comment on the proposal/,
      ],
      [
        "a withdrawal at no time",
        (c: Archive) => void (find(c, "comments", { proposal_id: "A" })["withdrawn_at"] = "yesterday"),
        /comments \.withdrawn_at is not a time/,
      ],
      ...(
        [
          ["held to no date", { held_to: "soon" }],
          ["held to before the meeting", { held_to: "2026-11-15" }],
          ["held over with no note", { note: " " }],
        ] as const
      ).map(
        ([label, over]) =>
          [
            `an item ${label}`,
            (c: Archive) =>
              void rowsOf(c, "statusEvents").push({
                ...find(c, "statusEvents", { proposal_id: "A", event_kind: "consider" }),
                id: 9,
                event_kind: "held-over",
                bound_rev: null,
                note: "Out of time",
                held_to: "2026-12-01",
                ...over,
              }),
            /statusEvents\[\d+\]: a held-over item names a date no earlier than the meeting, and a note/,
          ] as [string, (c: Archive) => void, RegExp],
      ),
      ...(
        [
          ["naming no event", { target_event_id: null }, /target_event_id belongs to/],
          ["of something not a hold", { target_event_id: "consider" }, /is no earlier hold-over of the proposal/],
          ["of a later event", { id: 8 }, /is no earlier event of the proposal/],
          ["of a hold already taken back", { id: 11, twice: true }, /takes back a hold that is already taken back/],
        ] as const
      ).map(
        ([label, over, why]) =>
          [
            `a hold-undone ${label}`,
            (c: Archive) => {
              const considered = find(c, "statusEvents", { proposal_id: "A", event_kind: "consider" });
              const row = { ...considered, bound_rev: null, note: null, held_to: null };
              const undone = { ...row, id: 10, event_kind: "hold-undone", target_event_id: 9 };
              const { twice, target_event_id, ...rest } = over as { twice?: boolean; target_event_id?: unknown; id?: number };
              const events = rowsOf(c, "statusEvents");
              events.push({ ...row, id: 9, event_kind: "held-over", note: "Out of time", held_to: "2026-12-01" });
              if (twice) events.push(undone);
              events.push({
                ...undone,
                ...rest,
                ...(target_event_id !== undefined && { target_event_id: target_event_id === "consider" ? considered["id"] : null }),
              });
            },
            why,
          ] as [string, (c: Archive) => void, RegExp],
      ),
    ])("must also hold together: %s", async (_, change, why) => {
      await refused(tampered(a, change), why);
    });
    it("takes a withdrawn suggestion whatever name its author withdrew it under, refuses hidden characters in one, and takes a declined one that was offered", async () => {
      const source = rowsOf(a, "proposalRevisions").find((r) => r["proposal_id"] === "A" && r["rev"] === 1)!;
      const own = (JSON.parse(String(source["changes_json"])) as { docId: string; text: string }[])[0]!;
      const sourceSha = await sha(own.text);
      const withdrawnBy = (reviewer: string, more = {}) =>
        tampered(
          a,
          (c) =>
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
              replacement: "Un.",
              author_fingerprint: "a".repeat(64),
              author_name: "Pat Member",
              created_at: "2026-11-17T00:00:00Z",
              reviewed_by: reviewer,
              reviewed_at: "2026-11-17T01:00:00Z",
              applied_rev: null,
              offered_id: null,
              withdrawn: 1,
              ...more,
            }),
        );
      // Half of a surrogate pair is refused as the rows arrive (backupFields.test.ts): SQLite stores it as replacement characters.
      for (const replacement of ["Un\u202E.", "Un\u{E0067}."])
        await refused(withdrawnBy("Pat Member", { replacement }), /passageSuggestions\[1\]\.replacement has a hidden character/);
      expect((await restore(withdrawnBy("Pat Member"))).status).toBe(201);
      // A name recorded at the time: its author may have been renamed between suggesting and withdrawing (#185).
      expect((await restore(withdrawnBy("Pat Newname"))).status).toBe(201);
      // Declined by someone else, then put to the committee: both stay.
      const offered = withdrawnBy("Chris Chair", { withdrawn: 0, offered_id: "A.a1" });
      expect((await restore(offered)).status).toBe(201);
      for (const more of [{ replacement: "Un.\u2028Deux." }, { reviewed_by: null, reviewed_at: null }])
        await refused(withdrawnBy("Pat Member", more), /has invalid target or revision references/);
    });
    it("is refused with a character the comment route refuses", async () => {
      for (const more of [{ body: "Fee: $50\u202E05$" }, { quote: "\u202E" }])
        await refused(
          tampered(a, (c) => void Object.assign(find(c, "comments", { committee_only: 0 }), more)),
          /invalid body or quote/,
        );
    });
    it("is refused with a line break other than a newline in a document or a revision", async () => {
      const text = "# Mini Bylaws\n\nOne.\u2028Two.\n";
      const hash = await sha(text);
      await refused(
        tampered(a, (c) => {
          Object.assign(find(c, "documents", { id: "bylaws" }), { text, sha: hash });
          rowsOf(c, "baseTexts").push({ set_id: "mini", doc_id: "bylaws", sha: hash, text });
        }),
        /documents\[1\] text holds a line break other than a newline/,
      );
      await refused(
        tampered(a, (c) => {
          const rev = find(c, "proposalRevisions", { proposal_id: "A", rev: 1 });
          const changes = JSON.parse(String(rev["changes_json"])) as { text: string }[];
          changes[0]!.text = changes[0]!.text.replace(/\n$/, "\u2028\n");
          rev["changes_json"] = JSON.stringify(changes);
        }),
        /proposalRevisions\[\d+\]/,
      );
    });
    it("is refused with a document or base text nested more than 32 deep", async () => {
      const text = `# Mini Bylaws\n\n${">".repeat(33)} One.\n`;
      const hash = await sha(text);
      const based = (c: Archive) => void rowsOf(c, "baseTexts").push({ set_id: "mini", doc_id: "bylaws", sha: hash, text });
      await refused(tampered(a, based), /baseTexts\[\d+\] text nests quotes or lists more than 32 deep/);
      await refused(
        tampered(a, (c) => (Object.assign(find(c, "documents", { id: "bylaws" }), { text, sha: hash }), based(c))),
        /documents\[1\] text nests quotes or lists more than 32 deep/,
      );
    });
    it("is refused with a proposal section nested more than 32 deep", async () => {
      await refused(
        tampered(a, (c) => {
          const rev = find(c, "proposalRevisions", { proposal_id: "A", rev: 1 });
          rev["sections_json"] = JSON.stringify([{ heading: "Justification", text: `${">".repeat(33)} x` }]);
        }),
        /proposalRevisions\[\d+\] has a body/,
      );
    });
    it("is refused as an amendment more than ten deep", async () => {
      const chain = tampered(a, (c) => {
        const base = find(c, "proposals", { id: "A.a1" });
        const rev = find(c, "proposalRevisions", { proposal_id: "A.a1" });
        for (let n = 1; n <= 11; n++) {
          const id = `X${n}`;
          rowsOf(c, "proposals").push({
            ...base,
            id,
            number: 10 + n,
            parent_id: n === 1 ? "A.a1" : `X${n - 1}`,
            status_id: "pending",
            lock_state: "draft",
            current_rev: 1,
          });
          rowsOf(c, "proposalRevisions").push({ ...rev, proposal_id: id });
        }
      });
      await refused(chain, /proposals\[13\] has an invalid parent or amendment depth/);
    });
    it("cuts what it echoes of the archive, so a huge id makes no huge refusal", async () => {
      const res = await restore(tampered(a, (c) => void (find(c, "proposals", { id: "A" })["id"] = "A".repeat(1_000_000))));
      expect(res.status).toBe(400);
      expect((await res.text()).length).toBeLessThan(40_000);
    });

    it.each([
      [
        "a proposer name the roster refuses",
        (c: Archive) => void (find(c, "proposals", { id: "A" })["proposer_name"] = "<i>"),
        /proposals\[1\]\.proposer_name is not a name the roster accepts/,
      ],
      [
        "an editor name the roster refuses",
        (c: Archive) => void (find(c, "proposalRevisions", { proposal_id: "A" })["editor_name"] = "<i>"),
        /proposalRevisions\[1\]\.editor_name is not a name the roster accepts/,
      ],
      [
        "an edition publisher the roster refuses",
        (c: Archive) => void (rowsOf(c, "editions")[0]!["published_by_name"] = "<i>"),
        /editions\[1\]\.published_by_name is not a name the roster accepts/,
      ],
      [
        "a document the set's config does not list",
        (c: Archive) => (
          rowsOf(c, "documents").push({ ...find(c, "documents", { id: "bylaws" }), id: "extra" }),
          rowsOf(c, "baseTexts").push({ ...find(c, "baseTexts", { sha: find(c, "documents", { id: "bylaws" })["sha"] }), doc_id: "extra" })
        ),
        /sets\[1\] does not hold exactly the configured documents/,
      ],
    ])("must also hold together: %s", async (_, change, why) => {
      await refused(tampered(a, change), why);
    });
    it("refuses a document over a million bytes, even with its own hash", async () => {
      const text = `# Mini Bylaws\n\n${"a".repeat(1_000_001)}\n`;
      const hash = await sha(text);
      await refused(
        tampered(
          a,
          (c) => (
            (find(c, "documents", { id: "bylaws" })["text"] = text),
            (find(c, "documents", { id: "bylaws" })["sha"] = hash),
            rowsOf(c, "baseTexts").push({ set_id: "mini", doc_id: "bylaws", sha: hash, text })
          ),
        ),
        /documents\[1\] is longer than 1,000,000 bytes/,
      );
    });
    it("refuses a document holding a text-direction control, even with its own hash", async () => {
      const text = "# Mini Bylaws\n\nFee: $50\u202E05$\n";
      const hash = await sha(text);
      await refused(
        tampered(
          a,
          (c) => (
            (find(c, "documents", { id: "bylaws" })["text"] = text),
            (find(c, "documents", { id: "bylaws" })["sha"] = hash),
            rowsOf(c, "baseTexts").push({ set_id: "mini", doc_id: "bylaws", sha: hash, text })
          ),
        ),
        /documents\[1\] text holds a text-direction control, a tag character/,
      );
    });
    describe("agreed wording and consensus", () => {
      /** A (under consideration on revision 1) gets agreed wording as revision 2, event 3. */
      const agreed = (c: Archive) => {
        const rev = find(c, "proposalRevisions", { proposal_id: "A" });
        rowsOf(c, "proposalRevisions").push({ ...rev, rev: 2, reason: "agree" });
        find(c, "proposals", { id: "A" })["current_rev"] = 2;
        const consider = find(c, "statusEvents", { proposal_id: "A" });
        rowsOf(c, "statusEvents").push({
          ...consider,
          id: 3,
          event_kind: "agree",
          bound_rev: 2,
          from_rev: 1,
          note: "Agreed in the meeting",
        });
      };
      it("round-trips an agreed wording and a decision by consensus", async () => {
        const archive = tampered(a, (c) => {
          agreed(c);
          Object.assign(find(c, "statusEvents", { proposal_id: "A.a1" }), { tally_json: null, consensus: 1 });
        });
        expect((await restore(archive)).status).toBe(201);
        const [p] = (await snapshot()).sets[0]!.proposals;
        expect(p?.considerationHistory.map((e) => [e.action, e.boundRev, e.fromRev])).toEqual([
          ["begin", 1, undefined],
          ["agree", 2, 1],
        ]);
        expect((await snapshot()).sets[0]!.proposals[1]?.statusHistory[0]?.consensus).toBe(true);
      });
      it.each([
        [
          "agreed wording that names no replaced revision",
          (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["from_rev"] = null)),
          /statusEvents\[3\]: from_rev belongs to agreed wording and to nothing else/,
        ],
        [
          "a from_rev that is no revision of the proposal",
          (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["from_rev"] = 7)),
          /statusEvents\[3\]: from_rev 7 is no revision of the proposal/,
        ],
        [
          "a from_rev that is another proposal's revision",
          (c: Archive) => (
            rowsOf(c, "proposalRevisions").push({ ...find(c, "proposalRevisions", { proposal_id: "A.a1" }), rev: 2 }),
            (find(c, "proposals", { id: "A.a1" })["current_rev"] = 2),
            rowsOf(c, "statusEvents").push({
              ...find(c, "statusEvents", { proposal_id: "A" }),
              id: 3,
              event_kind: "agree",
              bound_rev: 1,
              from_rev: 2,
            })
          ),
          /statusEvents\[3\]: from_rev 2 is no revision of the proposal/,
        ],
        [
          "a from_rev below the revision the proposal was filed at",
          (c: Archive) => (agreed(c), void (find(c, "proposals", { id: "A" })["filed_rev"] = 2)),
          /proposals\[1\] has no passage idea for its private history/,
        ],
        [
          "a from_rev on an event that is not agreed wording",
          (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["from_rev"] = 1),
          /statusEvents\[1\]: from_rev belongs to agreed wording and to nothing else/,
        ],
        [
          "agreed wording that is not a later revision",
          (c: Archive) => (agreed(c), void Object.assign(find(c, "statusEvents", { id: 3 }), { bound_rev: 1 })),
          /statusEvents\[3\]: agreed wording names a later revision and carries no vote/,
        ],
        [
          "agreed wording that carries a tally",
          (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["tally_json"] = '{"yes":1,"no":0,"abstain":0}')),
          /statusEvents\[3\]: agreed wording names a later revision and carries no vote/,
        ],
        [
          "a decision without objection that carries a tally",
          (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A.a1" })["without_objection"] = 1),
          /statusEvents\[2\]: without objection belongs to a decision recorded with no count or roll call/,
        ],
        [
          "a decision without objection that carries a roll",
          (c: Archive) =>
            void Object.assign(find(c, "statusEvents", { proposal_id: "A.a1" }), {
              tally_json: null,
              roll_json: '[{"member":"Pat Member","vote":"yes"}]',
              without_objection: 1,
            }),
          /statusEvents\[2\]: without objection belongs to a decision recorded with no count or roll call/,
        ],
        [
          "a consensus with a tally",
          (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A.a1" })["consensus"] = 1),
          /statusEvents\[2\]: consensus belongs to a decision recorded with no count, roll call or consent/,
        ],
        [
          "a consensus that reconsiders a decision",
          (c: Archive) => (
            Object.assign(find(c, "statusEvents", { proposal_id: "A.a1" }), { tally_json: null, consensus: 1 }),
            rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { proposal_id: "A.a1" }), id: 3, reconsiders_event_id: 2 })
          ),
          /proposals\[2\] state, status or lock does not match its history/,
        ],
        [
          "agreed wording that reconsiders a decision",
          (c: Archive) => (agreed(c), void (find(c, "statusEvents", { id: 3 })["reconsiders_event_id"] = 2)),
          /statusEvents\[3\]: agreed wording names a later revision and carries no vote/,
        ],
        [
          "a consensus on a consideration",
          (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A" })["consensus"] = 1),
          /statusEvents\[1\]: consensus belongs to a decision recorded with no count, roll call or consent/,
        ],
      ])("is refused with %s", async (_, change, why) => {
        await refused(tampered(a, change), why);
      });
    });
    describe("a reconsideration", () => {
      /** Event 3 reconsiders the decision (event 2) on A.a1, which reopens it under consideration. */
      const reconsidered = (c: Archive) => {
        const decided = find(c, "statusEvents", { proposal_id: "A.a1" });
        rowsOf(c, "statusEvents").push({ ...decided, id: 3, reconsiders_event_id: 2, tally_json: null, bound_rev: 1 });
        Object.assign(find(c, "proposals", { id: "A.a1" }), { status_id: "pending", lock_state: "considering" });
      };
      it("is taken, and restored in id order whatever the order of the rows", async () => {
        expect((await restore(tampered(a, (c) => (reconsidered(c), rowsOf(c, "statusEvents").reverse())))).status).toBe(201);
        expect(await count("status_events")).toBe(3);
      });
      it("must name an earlier event: one that comes later is refused", async () => {
        await refused(
          tampered(
            a,
            (c) => (
              reconsidered(c),
              Object.assign(find(c, "statusEvents", { id: 2 }), { reconsiders_event_id: 3 }),
              Object.assign(find(c, "statusEvents", { id: 3 }), { reconsiders_event_id: null })
            ),
          ),
          /proposals\[2\] state, status or lock does not match its history/,
        );
      });
    });

    describe("a placement or a correction", () => {
      /** Event 3 is A's recommendation (9 yes, 2 no, 1 abstain, revision 1), after its consideration (event 1). Placements and corrections name it, or something else. */
      const decided = (c: Archive) => {
        rowsOf(c, "statusEvents").push({
          ...find(c, "statusEvents", { id: 2 }),
          id: 3,
          proposal_id: "A",
          status_id: "recommended",
          tally_json: '{"yes":9,"no":2,"abstain":1}',
        });
        Object.assign(find(c, "proposals", { id: "A" }), { status_id: "recommended", lock_state: "decided" });
      };
      const placement =
        (over: Row = {}) =>
        (c: Archive) =>
          void rowsOf(c, "statusEvents").push({
            ...find(c, "statusEvents", { id: 3 }),
            id: 4,
            event_kind: "placement",
            target_event_id: 3,
            placement: "cut",
            carried: 1,
            question: "Remove from the report?",
            tally_json: '{"yes":7,"no":2,"abstain":0}',
            ...over,
          });
      const correction =
        (over: Row = {}) =>
        (c: Archive) =>
          void rowsOf(c, "statusEvents").push({
            ...find(c, "statusEvents", { id: 3 }),
            id: 5,
            event_kind: "correction",
            target_event_id: 3,
            bound_rev: null,
            note: "Miscopied from the minutes",
            ballot: "Minutes p. 2",
            tally_json: '{"yes":8,"no":3,"abstain":1}',
            ...over,
          });
      it("round-trips a placement and a correction of it and of the decision", async () => {
        const archive = tampered(
          a,
          (c) => (
            decided(c),
            placement()(c),
            correction()(c),
            correction({ id: 6, target_event_id: 4, tally_json: '{"yes":6,"no":3,"abstain":0}' })(c)
          ),
        );
        expect((await restore(archive)).status).toBe(201);
        expect(rowsOf(await exported(), "statusEvents")).toEqual(rowsOf(archive, "statusEvents"));
      });
      it("restores an edition that froze a placement vote and a corrected count", async () => {
        const frozen = {
          ...frozenV2(),
          package: ["A"],
          composite: { included: false, reason: "None" },
          proposals: [
            {
              id: "A",
              title: "T",
              number: 1,
              author: "Pat Member",
              cycle: "2027",
              status: "recommended",
              revision: 1,
              body: [],
              edits: {},
              blanks: {},
              passages: [],
              placement: "reserve",
              statusHistory: [
                {
                  id: "3",
                  status: "recommended",
                  tally: { yes: 9, no: 2, abstain: 1 },
                  corrections: [
                    {
                      id: "5",
                      tally: { yes: 8, no: 3, abstain: 1 },
                      reason: "Miscopied",
                      source: "Minutes",
                      by: "Chris Chair",
                      date: "2026-11-17",
                      recordedAt: "2026-11-17T00:00:00Z",
                    },
                  ],
                },
              ],
              considerationHistory: [{ id: "6", action: "begin", boundRev: 1, by: "Chris Chair", date: "2026-11-17" }],
              placementHistory: [
                {
                  id: "4",
                  decision: "3",
                  question: "Q?",
                  placement: "reserve",
                  carried: true,
                  boundRev: 1,
                  by: "Chris Chair",
                  tally: { yes: 7, no: 2, abstain: 0 },
                },
              ],
            },
          ],
        };
        await addEdition(t.db, { set: "mini", slug: "draft-2", frozen });
        const archive = await exported();
        expect((await restore(archive)).status).toBe(201);
        expect(rowsOf(await exported(), "editions")).toEqual(rowsOf(archive, "editions"));
      });
      it("refuses an edition whose base text does not match its hash, and one in another format", async () => {
        await addEdition(t.db, {
          set: "mini",
          slug: "draft-2",
          frozen: { ...frozenV2(), package: [], composite: { included: false, reason: "None" }, proposals: [] },
        });
        const archive = await exported();
        const edit = (change: (frozen: Record<string, any>) => void) =>
          tampered(archive, (c) => {
            const row = find(c, "editions", { slug: "draft-2" });
            const frozen = JSON.parse(String(row["snapshot_json"]));
            change(frozen);
            row["snapshot_json"] = JSON.stringify(frozen);
          });
        for (const change of [
          (f: Record<string, any>) => {
            f["baseTexts"][Object.keys(f["baseTexts"])[0]!] = "changed";
          },
          (f: Record<string, any>) => {
            f["v"] = 1;
          },
          (f: Record<string, any>) => {
            f["v"] = 3;
          },
        ]) {
          await refused(
            edit(change),
            /editions\[2\] (edition base does not match its hash|does not hold a frozen edition the reader can open)/,
          );
        }
      });
      it.each([
        [
          "a correction that names a later event",
          (c: Archive) => (decided(c), correction({ id: 4, target_event_id: 5 })(c), placement({ id: 5 })(c)),
          /statusEvents\[4\]: target_event_id 5 is no earlier event of the proposal/,
        ],
        [
          "a correction that names another proposal's event",
          (c: Archive) => (decided(c), correction({ proposal_id: "A.a1", status_id: "adopted" })(c)),
          /statusEvents\[4\]: target_event_id 3 is no earlier event of the proposal/,
        ],
        [
          "a correction that names a consent-only decision",
          (c: Archive) => (
            decided(c),
            Object.assign(find(c, "statusEvents", { id: 3 }), { tally_json: null, without_objection: 1 }),
            correction()(c)
          ),
          /statusEvents\[4\]: a correction corrects a recorded count/,
        ],
        [
          "a correction with no source",
          (c: Archive) => (decided(c), correction({ ballot: null })(c)),
          /statusEvents\[4\]: a correction carries a reason, a source and a count, and nothing else of a vote/,
        ],
        [
          "a correction with a roll and no tally",
          (c: Archive) => (decided(c), correction({ tally_json: null, roll_json: '[{"member":"Pat Member","vote":"yes"}]' })(c)),
          /statusEvents\[4\]: a correction carries a reason, a source and a count, and nothing else of a vote/,
        ],
        [
          "a correction whose tally is not its roll's count",
          (c: Archive) => (decided(c), correction({ roll_json: '[{"member":"Pat Member","vote":"yes"}]' })(c)),
          /statusEvents\[4\]: the tally is not its roll's count/,
        ],
        [
          "a placement that names itself",
          (c: Archive) => (decided(c), placement({ target_event_id: 4 })(c)),
          /statusEvents\[4\]: target_event_id 4 is no earlier event of the proposal/,
        ],
        [
          "a placement that targets a reconsideration row",
          (c: Archive) => (
            decided(c),
            rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 3 }), id: 4, reconsiders_event_id: 3, tally_json: null }),
            Object.assign(find(c, "proposals", { id: "A" }), { status_id: "discussing", lock_state: "considering" }),
            placement({ id: 5, target_event_id: 4 })(c)
          ),
          /statusEvents\[5\]: a placement targets a decision/,
        ],
        [
          "a placement on a status that is not a decision",
          (c: Archive) => (
            rowsOf(c, "statusEvents").push({
              ...find(c, "statusEvents", { id: 2 }),
              id: 3,
              proposal_id: "A",
              status_id: "discussing",
              bound_rev: null,
              tally_json: null,
            }),
            placement()(c)
          ),
          /statusEvents\[4\]: a placement targets a decision/,
        ],
        [
          "a placement on an amendment",
          (c: Archive) =>
            void rowsOf(c, "statusEvents").push({
              ...find(c, "statusEvents", { id: 2 }),
              id: 3,
              event_kind: "placement",
              target_event_id: 2,
              placement: "cut",
              carried: 1,
              question: "Remove it?",
            }),
          /statusEvents\[3\]: a placement targets a decision/,
        ],
        [
          "a placement with no manner",
          (c: Archive) => (decided(c), placement({ tally_json: null })(c)),
          /statusEvents\[4\]: a placement states its question, placement and outcome, and nothing else does/,
        ],
        [
          "a placement with no question",
          (c: Archive) => (decided(c), placement({ question: " " })(c)),
          /statusEvents\[4\]: a placement states its question, placement and outcome, and nothing else does/,
        ],
        [
          "a placement bound to other wording than its decision",
          (c: Archive) => {
            decided(c);
            rowsOf(c, "proposalRevisions").push({ ...find(c, "proposalRevisions", { proposal_id: "A" }), rev: 2, reason: "agree" });
            find(c, "proposals", { id: "A" })["current_rev"] = 2;
            placement({ bound_rev: 2 })(c);
          },
          /statusEvents\[4\]: a placement is bound to the decided wording/,
        ],
        [
          "a target on an event that is neither",
          (c: Archive) => void (find(c, "statusEvents", { id: 2 })["target_event_id"] = 1),
          /statusEvents\[2\]: target_event_id belongs to a placement, a correction, a hold taken back or an outcome/,
        ],
      ])("is refused with %s", async (_, change, why) => {
        await refused(tampered(a, change), why);
      });
    });

    describe("a report rationale", () => {
      /** Event 3 is A's recommendation on revision 1; rationale 1 was accepted for it, 2 corrects it and is pending, 3 was left stale by a later acceptance. */
      const decided = (c: Archive) => {
        rowsOf(c, "statusEvents").push({
          ...find(c, "statusEvents", { id: 2 }),
          id: 3,
          proposal_id: "A",
          status_id: "recommended",
          tally_json: '{"yes":9,"no":2,"abstain":1}',
        });
        Object.assign(find(c, "proposals", { id: "A" }), { status_id: "recommended", lock_state: "decided" });
      };
      const PRINT = "a".repeat(64);
      const row = (over: Row = {}): Row => ({
        id: 1,
        set_id: "mini",
        proposal_id: "A",
        decision_id: 3,
        bound_rev: 1,
        heading: "Justification",
        text: "Accepted words.",
        submitter_fingerprint: PRINT,
        submitter_name: "Pat Member",
        submitted_at: "2026-11-18T00:00:00Z",
        previous_accepted_id: null,
        acceptor_fingerprint: "c".repeat(64),
        acceptor_name: "Chris Chair",
        accepted_at: "2026-11-19T00:00:00Z",
        ...over,
      });
      const history = (c: Archive) => {
        decided(c);
        rowsOf(c, "reportRationales").push(
          row(),
          row({
            id: 2,
            text: "PRIVATE pending correction.",
            previous_accepted_id: 1,
            acceptor_fingerprint: null,
            acceptor_name: null,
            accepted_at: null,
          }),
          row({ id: 3, text: "Stale draft.", acceptor_fingerprint: null, acceptor_name: null, accepted_at: null }),
        );
      };
      it("round-trips pending, accepted and stale history through the admin archive, and only the accepted text reaches the snapshot", async () => {
        const archive = tampered(a, history);
        expect((await restore(archive)).status).toBe(201);
        expect(rowsOf(await exported(), "reportRationales")).toEqual(rowsOf(archive, "reportRationales"));
        const text = JSON.stringify(await snapshot());
        expect(text).toContain("Accepted words.");
        expect(text).not.toContain("PRIVATE");
        expect(text).not.toContain(PRINT);
      });
      it("is not offered by the paged export either when two acceptances replace the same one", async () => {
        expect((await restore(tampered(a, history))).status).toBe(201);
        await t.db
          .prepare(
            "UPDATE report_rationales SET acceptor_fingerprint = ?, acceptor_name = 'Chris Chair', accepted_at = '2026-11-19T00:00:00Z' WHERE id = 3",
          )
          .bind("c".repeat(64))
          .run();
        const download = await openBackupDownload(new AbortController().signal, (input, init) =>
          call(String(input), JSON.parse(String(init?.body)), ROOT),
        );
        await expect(download.verify()).rejects.toMatchObject({ refusal: { problems: [expect.stringContaining("already replaces")] } });
      });
      it.each([
        [
          "a rationale on an amendment",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { proposal_id: "A.a1" })),
          /reportRationales\[1\]: belongs to no top-level filed proposal/,
        ],
        [
          "a rationale for another proposal's decision",
          (c: Archive) => {
            history(c);
            rowsOf(c, "proposals").push({ ...find(c, "proposals", { id: "A" }), id: "B", number: 9 });
            rowsOf(c, "proposalRevisions").push({ ...find(c, "proposalRevisions", { proposal_id: "A" }), proposal_id: "B" });
            rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 3 }), id: 4, proposal_id: "B" });
            Object.assign(find(c, "reportRationales", { id: 1 }), { decision_id: 4 });
          },
          /reportRationales\[1\]: decision_id 4 is no decision of the proposal/,
        ],
        [
          "two acceptances that replace the same one",
          (c: Archive) => (
            history(c),
            Object.assign(find(c, "reportRationales", { id: 3 }), {
              acceptor_fingerprint: "c".repeat(64),
              acceptor_name: "Chris Chair",
              accepted_at: "2026-11-20T00:00:00Z",
            })
          ),
          /reportRationales: a row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
        ],
        [
          "a rationale bound to other wording than its decision",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { bound_rev: 2 })),
          /reportRationales\[1\]: bound_rev 2 is not the revision its decision voted/,
        ],
        [
          "a rationale on a status that is not a decision",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { decision_id: 1 })),
          /reportRationales\[1\]: decision_id 1 is no decision of the proposal/,
        ],
        [
          "a correction of something not accepted",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 2 }), { previous_accepted_id: 3 })),
          /reportRationales\[2\]: previous_accepted_id 3 is no earlier acceptance for the same decision and heading/,
        ],
        [
          "an acceptance with no time",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { accepted_at: null })),
          /reportRationales\[1\]: acceptor and acceptance time go together/,
        ],
        [
          "blank text",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { text: " " })),
          /reportRationales\[1\]: text is blank or too long/,
        ],
        [
          "an unsafe submitter name",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 1 }), { submitter_name: "<b>x</b>" })),
          /reportRationales\[1\]: submitter_name is not a name the roster accepts/,
        ],
      ])("is refused with %s, atomically", async (_, change, why) => {
        await refused(tampered(a, change), why);
      });
    });

    it("is refused whole when the database finds a rule the checks did not: nothing is written, and the old data stays", async () => {
      // A state the schema's CHECK rejects and the in-memory checks do not look at.
      await refused(
        tampered(a, (c) => void (find(c, "proposalRevisions", { proposal_id: "A" })["reason"] = "vanished")),
        /A row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
      );
      expect(await count("proposals")).toBe(3);
    });
  });
});
