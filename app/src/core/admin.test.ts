import { describe, expect, it } from "vitest";
import {
  cycleSlug,
  duplicateCycleSlugs,
  unknownKeys,
  validateStatuses,
} from "./admin";
describe("cycleSlug (SPEC §11)", () => {
  it("keeps a plain year", () => {
    expect(cycleSlug("2027")).toBe("2027");
  });
  it("maps runs of other characters to one dash", () => {
    expect(cycleSlug("2026-27!")).toBe("2026-27-");
  });
  it("flags duplicate slugs", () => {
    expect(duplicateCycleSlugs(["2027", "2026-27!", "2026-27?"])).toEqual(["2026-27-"]);
  });
});

describe("status config validation", () => {
  it("flags duplicate ids", () => {
    const r = validateStatuses([
      { id: "discussing", applies_to: ["proposal"] },
      { id: "discussing", applies_to: ["amendment"] },
    ]);
    expect(r.errors.join(" ")).toMatch(/duplicate/i);
  });
  it("flags two defaults for one kind", () => {
    const r = validateStatuses([
      { id: "a", applies_to: ["proposal"], default: true },
      { id: "b", applies_to: ["proposal"], default: true },
    ]);
    expect(r.errors.join(" ")).toMatch(/default/);
  });
  it("flags a bad charset id", () => {
    const r = validateStatuses([{ id: "Under Review!", applies_to: ["proposal"] }]);
    expect(r.errors.join(" ")).toMatch(/charset|characters/i);
  });
});

describe("config unknown keys", () => {
  it("lists unknown keys as warnings", () => {
    expect(unknownKeys({ cycle: "2027", cyle: "2027" }, ["cycle"])).toEqual(["cyle"]);
  });
});
