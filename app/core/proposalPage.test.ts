import { expect, it } from "vitest";
import {
  beforeRewording,
  formBarred,
  meetable,
  reasonsBy,
  revisedSinceFiling,
  rewordedAt,
  standingChip,
  wasAssigned,
} from "./proposalPage";
import { ANONYMOUS } from "./redact";
import type { Revision } from "./revisions";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const text = "## Rule 1\n\nQuiet for sixty minutes.\n";
const p = (over: object = {}) =>
  ({
    id: "Z",
    number: 1,
    author: "Lena Ortiz",
    state: "open",
    status: "review",
    cycle: "2027",
    locked: false,
    revision: 1,
    wordingRevision: 1,
    alternatives: [],
    blanks: {},
    statusHistory: [],
    considerationHistory: [],
    stateHistory: [],
    edits: { rules: [[2, 3, ["Forty."]]] },
    ...over,
  }) as unknown as SnapProposal;
const setOf = (...proposals: SnapProposal[]) =>
  ({
    config: {
      cycle: "2027",
      statuses: [
        { id: "review", label: "Under review" },
        { id: "rec", label: "Recommended", decided: true },
      ],
      documents: [{ id: "rules" }],
    },
    documents: [{ id: "rules", base: { sha: "a", text } }],
    proposals,
  }) as unknown as SetSnapshot;
const row = (rev: number, reason: string, over: Partial<Revision> = {}): Revision => ({
  rev,
  reason,
  by: "Lena Ortiz",
  date: `2026-12-0${rev}T10:00:00Z`,
  ...over,
});

it("gives an amendment whose words are in its parent, and a closed proposal, a chip of their own", () => {
  const child = p({ id: "Z.a1", parentId: "Z" });
  expect(standingChip(setOf(p(), child), child)).toEqual({ chip: "In #Z", decision: null });
  expect(standingChip(setOf(p()), p())).toBeNull();
  const closed = p({ state: "closed", stateHistory: [{ id: "9", event: "cycle-closed", by: "x", date: "2027-12-31", note: "Failed" }] });
  expect(standingChip(setOf(closed), closed)).toEqual({ chip: "Failed", decision: null });
});

it("tags a comment written before the wording last changed, and not for new reasons alone", () => {
  const revisedAt = "2026-12-12T10:00:00Z";
  expect(rewordedAt(p())).toBeUndefined();
  expect(rewordedAt(p({ revision: 2, wordingRevision: 2, revisedAt }))).toBe(revisedAt);
  expect(rewordedAt(p({ revision: 3, wordingFrom: 2, wordingRevision: 2, revisedAt }))).toBe(revisedAt); // only related since
  expect(rewordedAt(p({ revision: 3, wordingRevision: 2, revisedAt }))).toBe("unknown");
  const list = [row(1, "propose"), row(2, "agree"), row(3, "edit", { same: true }), row(4, "rebase")];
  expect(rewordedAt(p({ revision: 4, wordingRevision: 2, revisedAt }), list)).toBe(list[1]!.date);
  expect(rewordedAt(p({ revision: 3, revisedAt }), [row(1, "propose"), row(3, "edit", { same: true })])).toBeUndefined();
  expect(beforeRewording("2026-12-11T10:00:00Z", revisedAt)).toBe("before the wording changed on 12 Dec 2026");
  expect(beforeRewording("2026-12-13T10:00:00Z", revisedAt)).toBe("");
  expect(beforeRewording("2026-12-11T10:00:00Z", "unknown")).toBe("");
});

it("says whose reasons they are after an assignment, until the new author edits, and names nobody where names are hidden", () => {
  const event = (note: string) => ({ stateHistory: [{ id: "9", event: "assigned", by: "Ruth", date: "2026-12-03", note }] });
  const given = event("From Hal to Brooks to Lena Ortiz");
  const said = "Written by Hal to Brooks, before #Z was assigned to Lena Ortiz.";
  expect(reasonsBy(p(given))).toBe(said);
  expect(reasonsBy(p({ ...given, revision: 3 }), [row(1, "propose"), row(2, "edit", { by: "Hal to Brooks" }), row(3, "rebase")])).toBe(
    said,
  );
  expect(reasonsBy(p({ ...given, revision: 2 }), [row(1, "propose"), row(2, "edit")])).toBe("");
  expect(reasonsBy(p({ ...given, revision: 2 }))).toBe(""); // not known yet
  expect(reasonsBy(p({ ...given, author: ANONYMOUS }))).toBe("");
  expect(reasonsBy(p())).toBe("");
  expect([wasAssigned(p(given)), wasAssigned(p())]).toEqual([true, false]);
});

it("offers a meeting on what the committee has still to decide", () => {
  expect(meetable(setOf(p()), p())).toBe(true);
  expect(meetable(setOf(p()), p({ stateHistory: [{ id: "9", event: "held-over", by: "x", date: "2026-12-01", to: "2099-01-01" }] }))).toBe(
    true,
  );
  expect(meetable(setOf(p()), p({ state: "withdrawn" }))).toBe(false);
  const child = p({ id: "Z.a1", parentId: "Z" });
  expect(meetable(setOf(p(), child), child)).toBe(false);
  const decided = p({ status: "rec", locked: true, statusHistory: [{ id: "3", status: "rec" }] });
  expect(meetable(setOf(decided), decided)).toBe(false);
});

it("says why an open form can no longer be sent", () => {
  const chair = { name: "Ruth", roles: { bylaws: "chair" } } as never;
  const set = { ...setOf(p()), id: "bylaws" } as SetSnapshot;
  expect(formBarred("title", set, p({ locked: true }), chair)).toBe("The title can be changed once the vote is closed.");
  expect(formBarred("title", set, p({ state: "withdrawn" }), chair)).toMatch(/no longer open/);
  expect(formBarred("title", set, p({ minorityReport: { for: "A" } }), chair)).toMatch(/minority report/);
  expect(formBarred("title", set, p(), null)).toBe("Only the chair can change the title.");
  expect(formBarred("condition", set, p({ locked: true }), chair)).toBe("The Depends on line can be changed once the vote is closed.");
  expect(formBarred("condition", set, p(), chair)).toBe("It is not decided any more, so its author changes the line.");
  expect(formBarred("condition", set, p({ locked: true }), null)).toBe("Only the chair can change the Depends on line.");
  expect(formBarred("outcome", set, p(), chair)).toBe("Only an admin can record what became of it.");
  expect(formBarred("outcome", set, p(), { name: "Marta", admin: true, roles: {} } as never)).toMatch(/not closed/);
});

it("knows a proposal saved again after it was filed from one that only had drafts before", () => {
  expect(revisedSinceFiling(p())).toBe(false);
  expect(revisedSinceFiling(p({ revision: 3, wordingRevision: 3 }))).toBe(false); // filed as its third draft
  expect(revisedSinceFiling(p({ revision: 3, wordingRevision: 3, revisedAt: "2026-12-02T00:00:00Z" }))).toBe(true);
  expect(revisedSinceFiling(p({ revision: 4, wordingRevision: 3 }))).toBe(true); // related, restated or given a title
});
