import { expect, it } from "vitest";
import { draftsLine, revisionRows, type Revision } from "./revisions";

const at = (rev: number, reason: string, more: Partial<Revision> = {}): Revision => ({
  rev,
  reason,
  by: "Dev",
  date: "2026-12-30T14:02:00Z",
  ...more,
});
const list = [
  at(1, "create"),
  at(2, "edit"),
  at(3, "relate", { same: true }),
  at(4, "agree"),
  at(5, "edit", { same: true }),
  at(6, "title", { same: true, was: "No more than three terms" }),
  at(7, "rebase", { same: true }),
  at(8, "edit", { same: true, was: "Three terms" }),
];

it("lists every revision under its own number, saying what each one changed", () => {
  expect(revisionRows(list).map((r) => r.head)).toEqual([
    "Revision 1 · filed",
    "Revision 2 · wording edited",
    "Revision 3 · competing versions changed",
    "Revision 4 · agreed wording recorded by the chair",
    "Revision 5 · reasons or other details changed",
    "Revision 6 · title changed by the chair: was “No more than three terms”",
    "Revision 7 · restated on the adopted text",
    "Revision 8 · title changed: was “Three terms”",
  ]);
  expect(revisionRows(list, "M")[6]!.head).toBe("Revision 7 · restated on #M");
  expect(revisionRows(list)[5]!.meta).toMatch(/^Dev · /);
});

it("says what the Depends on line was before the chair changed it", () => {
  const rows = revisionRows([
    at(1, "create"),
    at(2, "condition", { same: true, wasLine: "" }),
    at(3, "condition", { same: true, wasLine: "Only if #2 passes" }),
  ]);
  expect(rows.map((r) => r.head)).toEqual([
    "Revision 1 · filed",
    "Revision 2 · Depends on line added by the chair",
    "Revision 3 · Depends on line changed by the chair: was “Only if #2 passes”",
  ]);
  expect(rows.map((r) => r.views)).toEqual([false, false, false]);
});

it("offers a comparison only where the wording changed", () => {
  expect(revisionRows(list).map((r) => r.views)).toEqual([false, true, false, true, false, false, false, false]);
});

it("gives the time as the reader's own, without naming a zone", () => {
  for (const r of revisionRows(list)) expect(r.meta).not.toContain("UTC");
});

it("says the title before on a row that changed the wording too", () => {
  const rows = revisionRows([at(1, "create"), at(2, "edit", { was: "Old" }), at(3, "agree", { was: "Older" })]);
  expect(rows[1]!.head).toBe("Revision 2 · wording edited · title was “Old”");
  expect(rows[2]!.head).toBe("Revision 3 · agreed wording recorded by the chair · title was “Older”");
});

it("says that the numbers before filing were drafts", () => {
  expect(draftsLine([])).toBe("");
  expect(draftsLine(list)).toBe("");
  expect(draftsLine([at(2, "file")])).toBe("Revision 1 was the author’s draft before filing and is not shown.");
  expect(draftsLine([at(3, "file"), at(4, "edit")])).toBe("Revisions 1 to 2 were the author’s drafts before filing and are not shown.");
});
