import { describe, expect, it } from "vitest";
import { sha256Hex } from "../hash";
import type { SetSnapshot, SnapProposal } from "../snapshot";
import { applyEdits, baseTextFor, blockingParent, buildFileText, editChanges, effectiveText, newChanges, ownParent, quoteTag, rejectNoOp, thirdDegreeWarning } from "./draft";

const BYLAWS = "# One\nAlpha.\nBeta.\nGamma.\n";
const RULES = "# Rules\nRule one.\nRule two.\n";
const prop = (id: string, edits: SnapProposal["edits"], parentId?: string): SnapProposal =>
  ({ id, number: 1, title: id, edits, ...(parentId && { parentId }) }) as unknown as SnapProposal;
const set = (proposals: SnapProposal[]): SetSnapshot =>
  ({ id: "lpo", config: {}, editions: [], proposals, documents: [{ id: "bylaws", base: { sha: "x", text: BYLAWS } }, { id: "rules", base: { sha: "y", text: RULES } }] }) as unknown as SetSnapshot;

describe("applyEdits", () => {
  it("applies line edits to the text, last first, so earlier line numbers stay true", () => {
    expect(applyEdits(BYLAWS, [[1, 2, ["Alpha 2."]], [3, 4, ["Gamma 2.", "Delta."]]])).toBe("# One\nAlpha 2.\nBeta.\nGamma 2.\nDelta.\n");
    expect(applyEdits(BYLAWS, [])).toBe(BYLAWS);
  });
});

describe("a proposal's text and the text it was written on", () => {
  const parent = prop("A", { bylaws: [[1, 2, ["Alpha 2."]] ] });
  const child = prop("A.a1", { bylaws: [[1, 2, ["Alpha 2."]], [3, 4, ["Gamma 2."]]] }, "A");
  const s = set([parent, child]);
  it("is the adopted text with the proposal's edits; an amendment's edits already carry its parent's", () => {
    expect(effectiveText(s, parent, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma.\n");
    expect(effectiveText(s, child, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma 2.\n");
    expect(effectiveText(s, parent, "rules")).toBe(RULES);
  });
  it("was written on the adopted text, or for an amendment on its parent's own text", () => {
    expect(baseTextFor(s, parent, "bylaws")).toBe(BYLAWS);
    expect(baseTextFor(s, child, "bylaws")).toBe("# One\nAlpha 2.\nBeta.\nGamma.\n");
    expect(baseTextFor(s, child, "rules")).toBe(RULES);
  });
  it("refuses a parent that is not in the snapshot rather than guessing the adopted text", () => {
    expect(() => baseTextFor(set([child]), child, "bylaws")).toThrow(/parent #A/);
  });
});

describe("changes sent to the Worker", () => {
  const parent = prop("A", { bylaws: [[1, 2, ["Alpha 2."]]], rules: [[2, 3, ["Rule two b."]]] });
  const s = set([parent]);
  it("an edit re-sends every document the proposal touches, each with the hash of the text it was written on", async () => {
    const changes = await editChanges(s, parent, { doc: "bylaws", text: "# One\nAlpha 3.\nBeta.\nGamma.\n" });
    expect(changes).toEqual([
      { doc: "bylaws", baseSha: await sha256Hex(BYLAWS), text: "# One\nAlpha 3.\nBeta.\nGamma.\n" },
      { doc: "rules", baseSha: await sha256Hex(RULES), text: "# Rules\nRule one.\nRule two b.\n" },
    ]);
  });
  it("a new change carries only the edited document, written on the adopted text or on the parent's", async () => {
    expect(await newChanges(s, undefined, { doc: "rules", text: "T\n" })).toEqual([{ doc: "rules", baseSha: await sha256Hex(RULES), text: "T\n" }]);
    expect(await newChanges(s, parent, { doc: "bylaws", text: "T\n" })).toEqual([{ doc: "bylaws", baseSha: await sha256Hex(effectiveText(s, parent, "bylaws")), text: "T\n" }]);
  });
});

describe("small checks", () => {
  it("rejects a no-op and keeps the trailing newline", () => {
    expect(() => rejectNoOp(["a"], ["a"])).toThrow(/unchanged/);
    expect(() => rejectNoOp(["a"], ["b"])).not.toThrow();
    expect(buildFileText("x\n", ["a", "b"])).toBe("a\nb\n");
    expect(buildFileText("x", ["a", "b"])).toBe("a\nb");
  });
  it("warns before a third level of amendments", () => {
    expect([0, 1, 2].map((d) => thirdDegreeWarning(d))).toEqual([false, false, true]);
  });
});

describe("an amendment's edit", () => {
  const parent = prop("A", { bylaws: [[1, 2, ["Alpha 2."]], ], rules: [[2, 3, ["Rule two b."]]] });
  const child = prop("A.a1", { bylaws: [[1, 2, ["Alpha 2."]], [3, 4, ["Gamma 2."]]], rules: [[2, 3, ["Rule two b."]]] }, "A");
  const s = set([parent, child]);
  it("re-sends only the documents it changes itself, not the ones it inherits from its parent", async () => {
    const changes = await editChanges(s, child, { doc: "bylaws", text: "# One\nAlpha 2.\nBeta.\nGamma 3.\n" });
    expect(changes.map((c) => c.doc)).toEqual(["bylaws"]);
  });
  it("still sends the edited document even when it is one the parent also changes", async () => {
    const changes = await editChanges(s, child, { doc: "rules", text: "# Rules\nRule one.\nRule two c.\n" });
    expect(changes.map((c) => c.doc).sort()).toEqual(["bylaws", "rules"]);
  });
});

describe("a parent that is behind", () => {
  const behind = { ...prop("A", {}), behind: { onto: "adopted", result: "rebased" } } as unknown as SnapProposal;
  const child = prop("A.a1", {}, "A");
  it("blocks writing under it, and is found as the edited proposal's own parent", () => {
    expect(blockingParent(set([behind]), behind)).toBe(behind);
    expect(blockingParent(set([prop("A", {})]), prop("A", {}))).toBeUndefined();
    expect(blockingParent(set([]), undefined)).toBeUndefined();
    expect(ownParent(set([behind, child]), child)).toBe(behind);
    expect(ownParent(set([behind]), behind)).toBeUndefined();
  });
});

describe("quoteTag", () => {
  it("differs per passage and repeats for the same one", () => {
    expect(quoteTag("One.")).toBe(quoteTag("One."));
    expect(quoteTag("One.")).not.toBe(quoteTag("Two."));
    expect(quoteTag("")).toBe(quoteTag(""));
  });
});
