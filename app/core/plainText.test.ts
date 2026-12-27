import { expect, it } from "vitest";
import type { SnapProposal } from "./snapshot";
import { blankDefs, plainText } from "./plainText";

it("copies headings as plain lines, without front matter or Markdown marks", () => {
  const merged = ["---", "a: 1", "---", "# Larkspur Bylaws", "", "## Article I", "### Section 1", "Dues are [[dues]].", ""];
  expect(plainText("Larkspur Bylaws", merged, { dues: { label: "Annual dues" } as never })).toBe(
    "Larkspur Bylaws\n\nArticle I\n\nSection 1\n\nDues are [Annual dues].",
  );
});

it("never copies a blank's name or an empty label", () => {
  const defs = { days: { label: "" }, quorum: { label: "quorum" } } as never;
  expect(plainText("T", ["[[fee]] [[days]] [[quorum]]"], defs)).toBe("T\n\n[to be chosen] [to be chosen] [to be chosen]");
});

it("takes a blank's label from the selected proposals that change the document", () => {
  const p = (id: string, doc: string, label: string) =>
    ({ id, edits: { [doc]: [] }, blanks: { days: { label } } }) as unknown as SnapProposal;
  const all = [p("1", "d", "Notice days"), p("2", "d", "Unselected"), p("3", "other", "Elsewhere")];
  expect(blankDefs(all, ["1", "3"], "d")["days"]?.label).toBe("Notice days");
});

it("keeps the first selected proposal's label where two share a blank name", () => {
  const p = (id: string, label: string) => ({ id, edits: { d: [] }, blanks: { days: { label } } }) as unknown as SnapProposal;
  expect(blankDefs([p("1", "First"), p("2", "Second")], ["1", "2"], "d")["days"]?.label).toBe("First");
});
