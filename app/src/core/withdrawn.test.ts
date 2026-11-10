import { describe, expect, it } from "vitest";
import { withdrawnNoteFor } from "../screens/Combine";
import type { Proposal } from "./snapshot";
import { dropWithdrawn, isWithdrawn, visibleProposals } from "./select";
const p = (id: string, over: Partial<Proposal> = {}): Proposal =>
  ({
    id,
    state: "open",
    merged: false,
    labels: [],
    status: "discussing",
    alternatives: [],
    ...over,
  }) as unknown as Proposal;

describe("isWithdrawn (SPEC §5 strict reading)", () => {
  it("is true for closed + unmerged without cycle-closed", () => {
    expect(isWithdrawn(p("1", { state: "closed" }))).toBe(true);
  });
  it("is false for open", () => {
    expect(isWithdrawn(p("1", { state: "open" }))).toBe(false);
  });
  it("is false for merged (folded amendments, certified packages)", () => {
    expect(isWithdrawn(p("1", { state: "closed", merged: true }))).toBe(false);
  });
  it("is false for cycle-closed (belongs to the past cycle view)", () => {
    expect(
      isWithdrawn(p("1", { state: "closed", labels: ["cycle-closed"] })),
    ).toBe(false);
  });
});

describe("dropWithdrawn (Combine shared-link selection)", () => {
  it("keeps others and reports the notice id", () => {
    const byId = new Map([
      ["1", p("1", { state: "closed" })],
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
  const w = p("w", { state: "closed" });
  const c = p("c", { state: "closed", labels: ["cycle-closed"] });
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
