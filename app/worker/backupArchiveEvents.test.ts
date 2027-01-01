import { beforeEach, describe, expect, it } from "vitest";
import { openBackupDownload } from "../core/backupTransfer";
import { addEdition, frozenV2 } from "./seedD1";
import {
  Archive,
  call,
  count,
  exported,
  find,
  restore,
  ROOT,
  Row,
  rowsOf,
  snapshot,
  t,
  tampered,
  builtArchive,
  refused,
} from "./backupKit";

// The staged restore of an archive that is not what the engine writes, in three files (with backup.test.ts's own) so that each runs on its own worker.
// Here: agreed wording and consensus, reconsiderations, placements and corrections, and report rationales.
describe("restore", { timeout: 60_000 }, () => {
  describe("an archive that is not what the engine writes", () => {
    let a: Archive;
    beforeEach(async () => void (a = await t.fixture(builtArchive)));

    describe("one result for several", () => {
      /** A second top-level proposal, and the decision on A and it recorded as one: events 11 and 12. */
      const together = (c: Archive, over: [Row, Row] = [{}, {}]) => {
        rowsOf(c, "proposals").push({ ...find(c, "proposals", { id: "A" }), id: "Z", number: 90, filing_key_hash: null });
        rowsOf(c, "proposalRevisions").push({ ...find(c, "proposalRevisions", { proposal_id: "A" }), proposal_id: "Z" });
        const base = {
          ...find(c, "statusEvents", { proposal_id: "A" }),
          event_kind: "status",
          status_id: "recommended",
          consensus: 1,
          note: null,
        };
        rowsOf(c, "statusEvents").push(
          { ...base, id: 11, ...over[0] },
          { ...base, id: 12, proposal_id: "Z", group_event_id: 11, ...over[1] },
        );
        for (const id of ["A", "Z"]) Object.assign(find(c, "proposals", { id }), { status_id: "recommended", lock_state: "decided" });
      };
      it("round-trips", async () => {
        const res = await restore(tampered(a, (c) => together(c)));
        expect([res.status, res.status === 201 ? "" : await res.text()]).toEqual([201, ""]);
        const z = (await snapshot()).sets[0]!.proposals.find((p) => p.id === "Z");
        expect(z?.statusHistory.at(-1)?.together).toEqual({ group: "11", with: ["A"] });
      });
      it.each<[string, [Row, Row], RegExp]>([
        ["a group whose first event names another", [{ group_event_id: 2 }, {}], /group_event_id 2 is no first event/],
        [
          "a group with two counts",
          [
            { consensus: 0, tally_json: '{"yes":3,"no":0,"abstain":0}' },
            { consensus: 0, tally_json: '{"yes":2,"no":1,"abstain":0}' },
          ],
          /group_event_id 11 is no first event/,
        ],
        ["a group further apart than one write makes it", [{}, { id: 60 }], /group_event_id 11 is no first event/],
        ["a group that names no event", [{}, { group_event_id: 77 }], /group_event_id 77 is no first event/],
        ["a group of two results", [{}, { consensus: 0, without_objection: 1 }], /group_event_id 11 is no first event/],
      ])("refuses %s", async (_, over, problem) => {
        await refused(
          tampered(a, (c) => together(c, over)),
          problem,
        );
      });
      it("refuses a proposal taken together with itself, and one in the same result twice", async () => {
        const problem = /^statusEvents\[\d+\]: group_event_id 11 is no first event/;
        const itself = tampered(a, (c) => {
          together(c, [{}, { proposal_id: "A" }]);
          Object.assign(find(c, "proposals", { id: "Z" }), { status_id: "discussing", lock_state: "draft" });
        });
        await refused(itself, problem);
        const twice = tampered(a, (c) => {
          together(c);
          rowsOf(c, "statusEvents").push({ ...find(c, "statusEvents", { id: 12 }), id: 13 });
        });
        await refused(twice, problem);
      });
      it("refuses an amendment's decision in a group", async () => {
        const archive = tampered(a, (c) => {
          const e = find(c, "statusEvents", { proposal_id: "A.a1" });
          e["group_event_id"] = e["id"];
        });
        await refused(archive, /group_event_id belongs to a decision on a top-level proposal/);
      });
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
        decliner_fingerprint: null,
        decliner_name: null,
        declined_at: null,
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
          row({
            id: 4,
            text: "PRIVATE declined draft.",
            acceptor_fingerprint: null,
            acceptor_name: null,
            accepted_at: null,
            decliner_fingerprint: "c".repeat(64),
            decliner_name: "Chris Chair",
            declined_at: "2026-11-19T00:00:00Z",
          }),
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
          "a decline with no time",
          (c: Archive) => (history(c), Object.assign(find(c, "reportRationales", { id: 4 }), { declined_at: null })),
          /reportRationales\[4\]: decliner and decline time go together/,
        ],
        [
          "a text both accepted and declined",
          (c: Archive) => (
            history(c),
            Object.assign(find(c, "reportRationales", { id: 1 }), { decliner_name: "Chris Chair", declined_at: "2026-11-20T00:00:00Z" })
          ),
          /reportRationales\[1\]: accepted and declined cannot both be/,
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
  });
});
