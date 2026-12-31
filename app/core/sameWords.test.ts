import { expect, test } from "vitest";
import type { Edit } from "./merge/difflib";
import { sameWords } from "./sameWords";
import type { SetSnapshot, SnapProposal } from "./snapshot";

const set = { documents: [{ id: "rules" }, { id: "bylaws" }] } as unknown as SetSnapshot;
const p = (rules: Edit[], bylaws: Edit[] = []) => ({ edits: { rules, bylaws } }) as unknown as SnapProposal;
const same = (a: SnapProposal, b: SnapProposal) => [sameWords(set, a, b), sameWords(set, b, a)];

test("two that write the shared sentence alike make the same change there, whatever else each changes", () => {
  const sixty: Edit = [6, 7, ["Notice is sixty days."]];
  expect(same(p([sixty]), p([sixty]))).toEqual([true, true]);
  expect(same(p([sixty]), p([[6, 8, ["Notice is sixty days.", "It goes by post."]]]))).toEqual([true, true]);
  expect(
    same(
      p([sixty]),
      p([
        [5, 7, ["Meetings are open.", "Notice is sixty days."]],
        [20, 21, ["Elsewhere."]],
      ]),
    ),
  ).toEqual([true, true]);
});

test("one different word in a shared sentence is a clash, also when others agree", () => {
  expect(same(p([[6, 7, ["Notice is sixty days."]]]), p([[6, 7, ["Notice is ninety days."]]]))).toEqual([false, false]);
  expect(same(p([[6, 8, ["Sixty.", "Post."]]]), p([[6, 8, ["Sixty.", "Email."]]]))).toEqual([false, false]);
  expect(same(p([[6, 7, ["Sixty."]]], [[1, 2, ["A."]]]), p([[6, 7, ["Sixty."]]], [[1, 2, ["B."]]]))).toEqual([false, false]);
});

test("where the sentences cannot be set side by side it says nothing of the sort", () => {
  expect(same(p([[6, 7, ["Sixty."]]]), p([[6, 8, ["Sixty."]]]))).toEqual([false, false]); // one strikes the next sentence too
  expect(same(p([[6, 7, ["Sixty."]]]), p([[8, 9, ["Sixty."]]]))).toEqual([false, false]); // they share no sentence
  expect(same(p([[6, 6, ["New."]]]), p([[6, 6, ["Other."]]]))).toEqual([false, false]);
  expect(same(p([]), p([[6, 7, ["Sixty."]]]))).toEqual([false, false]);
});
