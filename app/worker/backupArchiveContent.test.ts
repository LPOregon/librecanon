import { beforeEach, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "../core/hash";
import { Archive, count, find, restore, Row, rowsOf, t, tampered, builtArchive, refused } from "./backupKit";

// The staged restore of an archive that is not what the engine writes, in three files (with backup.test.ts's own) so that each runs on its own worker.
// Here: suggestions, the text a person wrote (characters, nesting, size) and the database's own rules.
describe("restore", { timeout: 60_000 }, () => {
  describe("an archive that is not what the engine writes", () => {
    let a: Archive;
    beforeEach(async () => void (a = await t.fixture(builtArchive)));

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
      [
        "a date put off to on an event that is no hold-over",
        (c: Archive) => void (find(c, "statusEvents", { proposal_id: "A", event_kind: "consider" })["held_to"] = "2026-12-01"),
        /statusEvents\[\d+\]: held_to belongs to a held-over item and to nothing else/,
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
    it("is refused whole when the database finds a rule the checks did not: nothing is written, and the old data stays", async () => {
      // A vote opened on no revision (`bound_rev`), which the schema's CHECK rejects and the in-memory checks do not look at.
      await refused(
        tampered(a, (c) => void (rowsOf(c, "statusEvents")[0]!["bound_rev"] = null)),
        /A row breaks a database rule \(a key used twice, an invalid value or too large a row\)\. The live record was not changed\./,
      );
      expect(await count("proposals")).toBe(3);
    });
  });
});
