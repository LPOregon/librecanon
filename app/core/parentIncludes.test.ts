import { expect, it } from "vitest";
import { parentIncludes } from "./proposalView";
import type { SetSnapshot, SnapProposal } from "./snapshot";

it("names the parent only when it holds everything the amendment changes", () => {
  const edits = { bylaws: [[0, 1, ["New."]]] };
  const p = (id: string, more: object = {}) => ({ id, edits, blanks: {}, ...more }) as unknown as SnapProposal;
  const set = { proposals: [p("M")] } as unknown as SetSnapshot;
  const child = (more: object = {}) => parentIncludes(set, p("M.a1", { parentId: "M", ...more }));
  expect(child()).toBe("M");
  expect(child({ edits: { bylaws: [[0, 1, ["Other."]]] } })).toBeUndefined();
  expect(child({ blanks: { nights: { label: "Nights", candidates: [] } } })).toBeUndefined();
  expect(child({ behind: { onto: "M", result: "conflict" } })).toBeUndefined();
  expect(parentIncludes(set, p("N"))).toBeUndefined();
});
