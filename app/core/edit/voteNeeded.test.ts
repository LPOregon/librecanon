import { expect, it } from "vitest";
import type { SetSnapshot } from "../snapshot";
import { voteNeeded } from "./voteNeeded";

const text = "# T\n\n## Article I - Name\n\nOne.\n\n## Article II - Dues\n\nTwo.\n";
const set = {
  documents: [
    { id: "bylaws", base: { sha: "a", text } },
    { id: "rules", base: { sha: "b", text } },
  ],
  config: {
    documents: [
      {
        id: "bylaws",
        title: "Bylaws",
        default_rule: { label: "Two-thirds vote" },
        amendment_rules: [{ articles: ["II"], label: "Every member's vote" }],
      },
      { id: "rules", title: "House Rules", default_rule: { label: "Majority vote" } },
    ],
  },
} as unknown as SetSnapshot;
const one: [number, number, string[]] = [4, 5, ["One more."]];
const two: [number, number, string[]] = [8, 9, ["Two more."]];

it("says what a first change to another document asks for", () => {
  expect(voteNeeded(set, { rules: [one] }, { rules: [one], bylaws: [one] })).toBe("This now needs a two-thirds vote (it changes Bylaws).");
});
it("names the article where the document has a rule for it", () => {
  expect(voteNeeded(set, { bylaws: [one] }, { bylaws: [one, two] })).toMatch(
    /^This now needs an every member's vote \(it changes Art\. II/,
  );
});
it("says nothing while the vote stays the same, or nothing was changed before", () => {
  expect(voteNeeded(set, { bylaws: [one] }, { bylaws: [one], rules: [one] })).toBe("");
  expect(voteNeeded(set, { rules: [one] }, { rules: [one, two] })).toBe("");
  expect(voteNeeded(set, {}, { rules: [one] })).toBe("");
});
