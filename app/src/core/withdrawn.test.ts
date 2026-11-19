import { describe, expect, it } from "vitest";
import { withdrawnNoteFor } from "./select";
import type { SnapProposal } from "./snapshot";
import { dropWithdrawn, isWithdrawn, visibleProposals } from "./select";
const p = (id: string, over: Partial<SnapProposal> = {}): SnapProposal =>
  ({
    id,
    state: "open",
    status: "discussing",
    alternatives: [],
    ...over,
  }) as unknown as SnapProposal;

describe("isWithdrawn (SPEC §5: the state says so)", () => {
  it("is true for a withdrawn proposal", () => {
    expect(isWithdrawn(p("1", { state: "withdrawn" }))).toBe(true);
  });
  it("is false for open", () => {
    expect(isWithdrawn(p("1", { state: "open" }))).toBe(false);
  });
  it("is false for closed: a folded amendment or one closed with its cycle is not withdrawn", () => {
    expect(isWithdrawn(p("1", { state: "closed", folded: true }))).toBe(false);
    expect(isWithdrawn(p("1", { state: "closed" }))).toBe(false);
  });
});

describe("dropWithdrawn (Combine shared-link selection)", () => {
  it("keeps others and reports the notice id", () => {
    const byId = new Map([
      ["1", p("1", { state: "withdrawn" })],
      ["2", p("2")],
    ]);
    expect(dropWithdrawn(byId, ["1", "2"])).toEqual({ ids: ["2"], dropped: ["1"] });
  });
});

describe("withdrawnNoteFor (clean link clears the notice)", () => {
  it("names dropped ids, then clears on a clean link", () => {
    expect(withdrawnNoteFor(["4"])).toEqual(["4"]);
    expect(withdrawnNoteFor([])).toEqual([]);
  });
});

describe("visibleProposals (Withdrawn filter only)", () => {
  const w = p("w", { state: "withdrawn" });
  const c = p("c", { state: "closed" });
  const o = p("o");
  it("All excludes withdrawn but keeps cycle-closed", () => {
    expect(visibleProposals([w, c, o], "all").map((x) => x.id)).toEqual(["c", "o"]);
  });
  it("a stale status filter excludes withdrawn", () => {
    expect(visibleProposals([w, o], "discussing").map((x) => x.id)).toEqual(["o"]);
  });
  it("Withdrawn shows only withdrawn", () => {
    expect(visibleProposals([w, c, o], "withdrawn").map((x) => x.id)).toEqual(["w"]);
  });
});
