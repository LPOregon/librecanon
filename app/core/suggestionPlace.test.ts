import { expect, it } from "vitest";
import { sha256Hex } from "./hash";
import type { SetSnapshot, SnapProposal } from "./snapshot";
import { suggestionWaits } from "./suggestionPlace";

const text = "# Bylaws\n\n## Article II – Members\n\n### Sec. 3. Dues\nDues are paid yearly.\n";
const set = {
  config: { documents: [{ id: "bylaws", title: "The Bylaws" }] },
  documents: [{ id: "bylaws", base: { text } }],
} as unknown as SetSnapshot;
// The proposal adds an article above, so its wording has the sentence two lines further down.
const added = "# Bylaws\n\n## Article I – Name\n\n## Article II – Members\n\n### Sec. 3. Dues\nDues are paid yearly.\n";
const p = { edits: { bylaws: [[2, 2, ["## Article I – Name", ""]]] } } as unknown as SnapProposal;
const at = async (start: number, written: string) => ({ docId: "bylaws", start, sha: await sha256Hex(written) });

it("names the place of a waiting suggestion, on the wording of the proposal it is on", async () => {
  expect(await suggestionWaits(set, p, await at(7, added))).toBe("Your suggested wording on Art. II §3 is waiting.");
  expect(await suggestionWaits(set, p, await at(0, added))).toBe("Your suggested wording on The Bylaws is waiting.");
});

it("names only the document once the wording the suggestion's line was counted in has changed", async () => {
  // Line 5 was Art. II §3 before the article was added above; today it is somewhere else.
  expect(await suggestionWaits(set, p, await at(5, text))).toBe("Your suggested wording on The Bylaws is waiting.");
});
