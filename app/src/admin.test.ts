import { describe, expect, it } from "vitest";
import { decryptAccess } from "./access";
import {
  checkFindOnce,
  checkWordCount,
  cycleSlug,
  duplicateCycleSlugs,
  encryptAccessToken,
  importDocument,
  refPath,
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

describe("import validator (SPEC §4)", () => {
  it("rejects double blanks", () => {
    const r = importDocument("# Title\n\nBody one.\n\n\nBody two.\n");
    expect(r.errors.join(" ")).toMatch(/two blank lines/);
  });
  it("rejects a pasted-mismatch word count", () => {
    expect(() => checkWordCount("one two three 4", "one two")).toThrow(/word count/i);
  });
  it("keeps a short (a)-item on one line (bylaws2md.py:106)", () => {
    const r = importDocument("# T\n\n(a) First claim. Second claim.\n");
    expect(r.errors).toEqual([]);
    expect(r.text).toContain("(a) First claim. Second claim.\n");
    expect(r.builtWords).toBe(r.sourceWords);
  });
});

describe("seed checker (SPEC §12)", () => {
  const doc = "Alpha.\nBeta.\nGamma.\n";
  it("fails a find occurring 0 times", () => {
    expect(checkFindOnce(doc, "Missing.")).toMatch(/occurs 0/);
  });
  it("fails a find occurring twice", () => {
    expect(checkFindOnce("Beta.\nBeta.\n", "Beta.")).toMatch(/occurs 2/);
  });
  it("passes exactly once", () => {
    expect(checkFindOnce(doc, "Beta.")).toBeNull();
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

describe("seed ref path (stacked bases keep slashes)", () => {
  it("leaves slashes raw", () => {
    expect(refPath("lpo/p/4.0-x")).toBe("/git/refs/heads/lpo/p/4.0-x");
    expect(refPath("main")).toBe("/git/refs/heads/main");
  });
});

describe("access encryption (SPEC §10)", () => {
  it("round-trips through decryptAccess with make_access params", async () => {
    const file = await encryptAccessToken("ghp_test-token", "one two three four five", "2027", "2027-04-30");
    expect(file).toMatchObject({ v: 1, kdf: "PBKDF2-SHA256", iter: 600000, cycle: "2027", expires: "2027-04-30" });
    await expect(decryptAccess("one two three four five", file)).resolves.toBe("ghp_test-token");
  });
});
